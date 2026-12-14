import { Injectable, Logger, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ASSISTANT_ROLES, BUSINESS_TZ, dateKey, isoWeekday, timeKey, type BriefAiStatus, type BriefFacts, type DailyBrief, type Role } from '@enviro/shared';
import { loadConfig } from '../config';
import { PrismaService } from '../prisma/prisma.service';
import { BriefFactsService } from './brief-facts.service';
import { AssistantUnavailable, ClaudeService, textOf } from './claude.service';
import { BRIEF_INSTRUCTIONS, COMPANY_CONTEXT, managerContext } from './prompts';
import { ScopeService } from './scope.service';

const CHECK_EVERY_MS = 5 * 60_000;

/** The morning brief: facts from the records, plus Claude's short written summary on top. */
@Injectable()
export class BriefService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('DailyBrief');
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly facts: BriefFactsService,
    private readonly scopes: ScopeService,
    private readonly claude: ClaudeService,
  ) {}

  onModuleInit() {
    if (loadConfig().NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.runScheduled(), CHECK_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Today's brief for this manager, preparing it now if it hasn't been done yet. */
  async today(userId: string, role: Role): Promise<DailyBrief> {
    const today = dateKey(new Date());
    const existing = await this.prisma.dailyBrief.findUnique({ where: { userId_date: { userId, date: new Date(`${today}T00:00:00Z`) } } });
    // If Claude wasn't available earlier but is now (for example the key was just added), write the summary now.
    const wasUnavailable = existing && ['NOT_SET_UP', 'TURNED_OFF', 'OVER_BUDGET'].includes(existing.aiStatus);
    if (existing && !(wasUnavailable && (await this.claude.status()).availability === 'READY')) return this.toDto(existing);
    return this.generate(userId, role);
  }

  async history(userId: string): Promise<{ id: string; date: string; aiStatus: string; count: number }[]> {
    const rows = await this.prisma.dailyBrief.findMany({ where: { userId }, orderBy: { date: 'desc' }, take: 30 });
    return rows.map((r) => ({ id: r.id, date: r.date.toISOString().slice(0, 10), aiStatus: r.aiStatus, count: (r.facts as unknown as BriefFacts).items.length }));
  }

  async byDate(userId: string, date: string): Promise<DailyBrief | null> {
    const row = await this.prisma.dailyBrief.findUnique({ where: { userId_date: { userId, date: new Date(`${date}T00:00:00Z`) } } });
    return row ? this.toDto(row) : null;
  }

  /** Works out the facts again and asks Claude for a fresh summary. */
  async generate(userId: string, role: Role, now = new Date()): Promise<DailyBrief> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { firstName: true, lastName: true } });
    const scope = await this.scopes.forUser(userId, role);
    const facts = await this.facts.collect(scope, now);
    let summary: string | null = null;
    let aiStatus: BriefAiStatus = 'OK';
    let model: string | null = null;
    try {
      const nowTime = timeKey(now, BUSINESS_TZ);
      const response = await this.claude.create('BRIEF', userId, {
        max_tokens: 16000,
        output_config: { effort: 'medium' },
        system: [
          { type: 'text', text: COMPANY_CONTEXT, cache_control: { type: 'ephemeral' } },
          { type: 'text', text: `${managerContext({ ...user, role, scopeAll: scope.all, today: longDate(facts.date), nowTime })}\n\n${BRIEF_INSTRUCTIONS}` },
        ],
        messages: [{ role: 'user', content: `Facts for the brief (JSON):\n${JSON.stringify({ items: facts.items, stats: facts.stats })}` }],
      });
      model = response.model;
      summary = response.stop_reason === 'refusal' ? null : textOf(response.content) || null;
      if (!summary) aiStatus = 'FAILED';
    } catch (e) {
      if (e instanceof AssistantUnavailable) aiStatus = e.reason as BriefAiStatus;
      else if (e instanceof ServiceUnavailableException) aiStatus = 'FAILED';
      else throw e;
    }
    const date = new Date(`${facts.date}T00:00:00Z`);
    const data = { facts: facts as unknown as Prisma.InputJsonValue, summary, aiStatus, model, generatedAt: new Date() };
    const row = await this.prisma.dailyBrief.upsert({
      where: { userId_date: { userId, date } },
      create: { userId, date, ...data },
      update: data,
    });
    return this.toDto(row);
  }

  /** Every few minutes: once it's past the brief time, prepare today's brief for each manager who doesn't have one. */
  async runScheduled(now = new Date()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const settings = await this.claude.settings();
      const today = dateKey(now);
      if (settings.briefWeekdaysOnly && isoWeekday(today) > 5) return 0;
      if (timeKey(now) < settings.briefTime) return 0;
      const managers = await this.prisma.user.findMany({
        where: { role: { in: [...ASSISTANT_ROLES] }, status: 'ACTIVE', dailyBriefs: { none: { date: new Date(`${today}T00:00:00Z`) } } },
        select: { id: true, role: true },
      });
      for (const m of managers) {
        try {
          await this.generate(m.id, m.role, now);
        } catch (e) {
          this.log.error(`Could not prepare the brief for ${m.id}: ${(e as Error).message}`);
        }
      }
      return managers.length;
    } finally {
      this.running = false;
    }
  }

  private toDto(row: { id: string; date: Date; generatedAt: Date; facts: Prisma.JsonValue; summary: string | null; aiStatus: string }): DailyBrief {
    return {
      id: row.id,
      date: row.date.toISOString().slice(0, 10),
      generatedAt: row.generatedAt.toISOString(),
      facts: row.facts as unknown as BriefFacts,
      summary: row.summary,
      aiStatus: row.aiStatus as BriefAiStatus,
    };
  }
}

export function longDate(key: string): string {
  return new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${key}T00:00:00Z`));
}
