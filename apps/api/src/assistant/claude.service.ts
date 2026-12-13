import Anthropic from '@anthropic-ai/sdk';
import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ASSISTANT_MODELS,
  BUSINESS_TZ,
  DEFAULT_ASSISTANT_SETTINGS,
  dateKey,
  startOfDay,
  usageCostUsd,
  type AssistantAvailability,
  type AssistantFeature,
  type AssistantModel,
  type AssistantSettings,
  type AssistantSettingsInput,
  type AssistantStatus,
  type AssistantUsageReport,
} from '@enviro/shared';
import { AuditService } from '../audit/audit.service';
import { decryptSecret, encryptSecret } from '../common/crypto';
import { loadConfig } from '../config';
import { PrismaService } from '../prisma/prisma.service';

const SETTINGS_KEY = 'assistant';

interface StoredSettings {
  enabled: boolean;
  model: AssistantModel;
  monthlyBudgetUsd: number;
  briefTime: string;
  briefWeekdaysOnly: boolean;
  apiKeyEnc?: string | null;
}

export type CreateParams = Omit<Anthropic.Beta.Messages.MessageCreateParamsNonStreaming, 'model'>;

/** Thrown when the assistant can't be used right now, with a message a manager can act on. */
export class AssistantUnavailable extends ServiceUnavailableException {
  constructor(public readonly reason: AssistantAvailability) {
    super({
      statusCode: 503,
      code: `ASSISTANT_${reason}`,
      message:
        reason === 'NOT_SET_UP'
          ? 'The Claude assistant has not been set up yet. The Owner can add the key in Settings > Claude assistant.'
          : reason === 'TURNED_OFF'
            ? 'The Claude assistant is turned off. The Owner can turn it back on in Settings > Claude assistant.'
            : "This month's Claude spending limit has been reached. The Owner can raise it in Settings > Claude assistant.",
    });
  }
}

/** The one place the app talks to Claude. Keeps the key safe, checks the spending limit and records every call's cost. */
@Injectable()
export class ClaudeService {
  private readonly log = new Logger('Claude');
  private client: { key: string; client: Anthropic } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async stored(): Promise<StoredSettings> {
    const row = await this.prisma.setting.findUnique({ where: { key: SETTINGS_KEY } });
    const value = (row?.value ?? {}) as Partial<StoredSettings>;
    const merged = { ...DEFAULT_ASSISTANT_SETTINGS, ...value } as StoredSettings;
    if (!ASSISTANT_MODELS.includes(merged.model)) merged.model = DEFAULT_ASSISTANT_SETTINGS.model;
    return merged;
  }

  private apiKey(s: StoredSettings): { key: string | null; source: AssistantSettings['keySource'] } {
    const config = loadConfig();
    if (config.ANTHROPIC_API_KEY) return { key: config.ANTHROPIC_API_KEY, source: 'SERVER' };
    if (s.apiKeyEnc) return { key: decryptSecret(s.apiKeyEnc, config.encryptionKey), source: 'APP' };
    return { key: null, source: 'NONE' };
  }

  async settings(): Promise<AssistantSettings> {
    const s = await this.stored();
    const { key, source } = this.apiKey(s);
    return {
      enabled: s.enabled,
      model: s.model,
      monthlyBudgetUsd: s.monthlyBudgetUsd,
      briefTime: s.briefTime,
      briefWeekdaysOnly: s.briefWeekdaysOnly,
      keySource: source,
      keyHint: key ? `…${key.slice(-4)}` : null,
    };
  }

  async updateSettings(actorId: string, input: AssistantSettingsInput, ip: string | null): Promise<AssistantSettings> {
    const before = await this.stored();
    const config = loadConfig();
    let apiKeyEnc = before.apiKeyEnc ?? null;
    if (input.clearApiKey) apiKeyEnc = null;
    if (input.apiKey) apiKeyEnc = encryptSecret(input.apiKey, config.encryptionKey);
    const next: StoredSettings = {
      enabled: input.enabled,
      model: input.model,
      monthlyBudgetUsd: input.monthlyBudgetUsd,
      briefTime: input.briefTime,
      briefWeekdaysOnly: input.briefWeekdaysOnly,
      apiKeyEnc,
    };
    await this.prisma.setting.upsert({
      where: { key: SETTINGS_KEY },
      create: { key: SETTINGS_KEY, value: next as unknown as Prisma.InputJsonValue },
      update: { value: next as unknown as Prisma.InputJsonValue },
    });
    const changed = (['enabled', 'model', 'monthlyBudgetUsd', 'briefTime', 'briefWeekdaysOnly'] as const).filter((k) => before[k] !== next[k]);
    await this.audit.record({
      actorId,
      action: 'assistant.settings_updated',
      entityType: 'Setting',
      entityId: SETTINGS_KEY,
      // The key itself is never written to the audit log.
      metadata: {
        changed,
        ...Object.fromEntries(changed.map((k) => [k, next[k]])),
        apiKey: input.apiKey ? 'replaced' : input.clearApiKey ? 'removed' : 'unchanged',
      },
      ip,
    });
    return this.settings();
  }

  /** First moment of this calendar month in Canberra. */
  private monthStart(now = new Date()): Date {
    return startOfDay(`${dateKey(now, BUSINESS_TZ).slice(0, 7)}-01`);
  }

  async spentThisMonth(): Promise<number> {
    const agg = await this.prisma.assistantUsage.aggregate({ where: { createdAt: { gte: this.monthStart() } }, _sum: { costUsd: true } });
    return agg._sum.costUsd ?? 0;
  }

  /** What the assistant has cost this month, by feature and by person. */
  async usageReport(): Promise<AssistantUsageReport> {
    const since = this.monthStart();
    const s = await this.stored();
    const [byFeature, byPerson] = await Promise.all([
      this.prisma.assistantUsage.groupBy({ by: ['feature'], where: { createdAt: { gte: since } }, _sum: { costUsd: true }, _count: true }),
      this.prisma.assistantUsage.groupBy({ by: ['userId'], where: { createdAt: { gte: since } }, _sum: { costUsd: true }, _count: true }),
    ]);
    const users = await this.prisma.user.findMany({
      where: { id: { in: byPerson.map((p) => p.userId).filter((id): id is string => !!id) } },
      select: { id: true, firstName: true, lastName: true },
    });
    const names = new Map(users.map((u) => [u.id, `${u.firstName} ${u.lastName}`]));
    return {
      month: dateKey(since, BUSINESS_TZ).slice(0, 7),
      totalUsd: round(byFeature.reduce((t, f) => t + (f._sum.costUsd ?? 0), 0)),
      budgetUsd: s.monthlyBudgetUsd,
      calls: byFeature.reduce((t, f) => t + f._count, 0),
      byFeature: byFeature.map((f) => ({ feature: f.feature, calls: f._count, costUsd: round(f._sum.costUsd ?? 0) })),
      byPerson: byPerson
        .map((p) => ({ userId: p.userId, name: p.userId ? (names.get(p.userId) ?? 'Former staff member') : 'Former staff member', calls: p._count, costUsd: round(p._sum.costUsd ?? 0) }))
        .sort((a, b) => b.costUsd - a.costUsd),
    };
  }

  async status(): Promise<AssistantStatus> {
    const s = await this.stored();
    const spent = await this.spentThisMonth();
    return { availability: this.availability(s, spent), model: s.model, spentThisMonthUsd: round(spent), monthlyBudgetUsd: s.monthlyBudgetUsd };
  }

  private availability(s: StoredSettings, spent: number): AssistantAvailability {
    if (!this.apiKey(s).key) return 'NOT_SET_UP';
    if (!s.enabled) return 'TURNED_OFF';
    if (spent >= s.monthlyBudgetUsd) return 'OVER_BUDGET';
    return 'READY';
  }

  /** Throws AssistantUnavailable unless the assistant can be used now. */
  async ready(): Promise<{ client: Anthropic; model: AssistantModel }> {
    const s = await this.stored();
    const availability = this.availability(s, await this.spentThisMonth());
    if (availability !== 'READY') throw new AssistantUnavailable(availability);
    const key = this.apiKey(s).key!;
    if (this.client?.key !== key) {
      this.client = { key, client: new Anthropic({ apiKey: key, baseURL: loadConfig().ANTHROPIC_BASE_URL, maxRetries: 2, timeout: 120_000 }) };
    }
    return { client: this.client.client, model: s.model };
  }

  /**
   * Sends one request to Claude and records what it cost.
   * If Claude's safety checks decline a request, Anthropic retries it on another Claude model automatically ("fallbacks").
   */
  async create(feature: AssistantFeature, userId: string | null, params: CreateParams): Promise<Anthropic.Beta.Messages.BetaMessage> {
    const { client, model } = await this.ready();
    const fallbacks = model === 'claude-haiku-5-5' ? {} : { betas: ['server-side-fallback-2026-07-01'] as Anthropic.Beta.AnthropicBeta[], fallbacks: 'default' as const };
    try {
      const response = await client.beta.messages.create({ model, ...fallbacks, ...params });
      const u = response.usage;
      const tokens = {
        inputTokens: u.input_tokens ?? 0,
        outputTokens: u.output_tokens ?? 0,
        cacheReadTokens: u.cache_read_input_tokens ?? 0,
        cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
      };
      await this.prisma.assistantUsage.create({
        data: { userId, feature, model: response.model ?? model, ...tokens, costUsd: usageCostUsd(model, tokens) },
      });
      return response;
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
        this.log.warn(`Claude rejected the API key: ${e.message}`);
        throw new ServiceUnavailableException({ statusCode: 503, code: 'ASSISTANT_BAD_KEY', message: 'Claude did not accept the API key. The Owner can check it in Settings > Claude assistant.' });
      }
      if (e instanceof Anthropic.RateLimitError) {
        throw new ServiceUnavailableException({ statusCode: 503, code: 'ASSISTANT_BUSY', message: 'Claude is busy right now. Please try again in a minute.' });
      }
      if (e instanceof Anthropic.APIError) {
        this.log.error(`Claude request failed (${e.status ?? 'no status'}): ${e.message}`);
        throw new ServiceUnavailableException({ statusCode: 503, code: 'ASSISTANT_FAILED', message: "Claude couldn't answer just now. Please try again." });
      }
      throw e;
    }
  }
}

export function round(n: number, dp = 2): number {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}

/** The text Claude wrote, ignoring its private reasoning and tool calls. */
export function textOf(content: Anthropic.Beta.Messages.BetaContentBlock[]): string {
  return content
    .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n\n')
    .trim();
}
