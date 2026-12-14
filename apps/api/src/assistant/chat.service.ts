import type Anthropic from '@anthropic-ai/sdk';
import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BUSINESS_TZ, dateKey, timeKey, type ChatRequest, type ChatTurn, type Conversation, type ConversationSummary, type Draft, type Role } from '@enviro/shared';
import { PrismaService } from '../prisma/prisma.service';
import { longDate } from './brief.service';
import { ChatTools, PREPARE_DRAFT } from './chat-tools';
import { ClaudeService, textOf } from './claude.service';
import { CHAT_INSTRUCTIONS, COMPANY_CONTEXT, managerContext } from './prompts';
import { ScopeService } from './scope.service';

type Msg = Anthropic.Beta.Messages.BetaMessageParam;
type Block = Anthropic.Beta.Messages.BetaContentBlock;

/** Most lookups Claude may do for one question before it must answer. */
const MAX_STEPS = 8;

/** Questions and requests: Claude answers using read-only lookups, and writes drafts the manager sends themselves. */
@Injectable()
export class ChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly claude: ClaudeService,
    private readonly tools: ChatTools,
    private readonly scopes: ScopeService,
  ) {}

  async list(userId: string): Promise<ConversationSummary[]> {
    const rows = await this.prisma.assistantConversation.findMany({ where: { userId }, orderBy: { updatedAt: 'desc' }, take: 50, select: { id: true, title: true, updatedAt: true } });
    return rows.map((r) => ({ id: r.id, title: r.title, updatedAt: r.updatedAt.toISOString() }));
  }

  async get(userId: string, id: string): Promise<Conversation> {
    const row = await this.prisma.assistantConversation.findFirst({ where: { id, userId } });
    if (!row) throw new NotFoundException('That conversation was not found');
    return this.toDto(row);
  }

  async remove(userId: string, id: string): Promise<void> {
    const { count } = await this.prisma.assistantConversation.deleteMany({ where: { id, userId } });
    if (!count) throw new NotFoundException('That conversation was not found');
  }

  async send(userId: string, role: Role, input: ChatRequest): Promise<Conversation> {
    const existing = input.conversationId ? await this.prisma.assistantConversation.findFirst({ where: { id: input.conversationId, userId } }) : null;
    if (input.conversationId && !existing) throw new NotFoundException('That conversation was not found');
    // Make sure Claude is available before saving anything.
    await this.claude.ready();

    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { firstName: true, lastName: true } });
    const scope = await this.scopes.forUser(userId, role);
    const now = new Date();
    const transcript: Msg[] = [...((existing?.transcript ?? []) as unknown as Msg[]), { role: 'user', content: input.message }];
    const turnTimes: string[] = [...((existing?.turnTimes ?? []) as string[]), now.toISOString()];
    const system: Anthropic.Beta.Messages.BetaTextBlockParam[] = [
      { type: 'text', text: `${COMPANY_CONTEXT}\n\n${CHAT_INSTRUCTIONS}`, cache_control: { type: 'ephemeral' } },
      { type: 'text', text: managerContext({ ...user, role, scopeAll: scope.all, today: longDate(dateKey(now)), nowTime: timeKey(now, BUSINESS_TZ) }) },
    ];

    for (let step = 1; step <= MAX_STEPS; step++) {
      const response = await this.claude.create('CHAT', userId, {
        max_tokens: 16000,
        output_config: { effort: 'medium' },
        system,
        tools: this.tools.definitions(),
        // On the last step, Claude must answer with what it has.
        tool_choice: step === MAX_STEPS ? { type: 'none' } : { type: 'auto' },
        // Reuse the conversation so far from Anthropic's short-term cache (cheaper on follow-up questions).
        cache_control: { type: 'ephemeral' },
        messages: transcript,
      });
      transcript.push({ role: 'assistant', content: response.content as Anthropic.Beta.Messages.BetaContentBlockParam[] });
      if (response.stop_reason === 'pause_turn') continue;
      if (response.stop_reason !== 'tool_use') break;
      const results: Anthropic.Beta.Messages.BetaToolResultBlockParam[] = [];
      for (const block of response.content) {
        if (block.type !== 'tool_use') continue;
        const r = await this.tools.run(scope, block.name, block.input);
        results.push({ type: 'tool_result', tool_use_id: block.id, content: r.content, ...(r.isError ? { is_error: true } : {}) });
      }
      transcript.push({ role: 'user', content: results });
    }
    turnTimes.push(new Date().toISOString());

    const data = { transcript: transcript as unknown as Prisma.InputJsonValue, turnTimes };
    const row = existing
      ? await this.prisma.assistantConversation.update({ where: { id: existing.id }, data })
      : await this.prisma.assistantConversation.create({ data: { userId, title: titleFrom(input.message), ...data } });
    return this.toDto(row);
  }

  /** Turns the raw messages into what the manager sees: their questions, the answers, drafts and what was looked at. */
  private toDto(row: { id: string; title: string; updatedAt: Date; transcript: Prisma.JsonValue; turnTimes: Prisma.JsonValue }): Conversation {
    const transcript = (row.transcript ?? []) as unknown as Msg[];
    const times = (row.turnTimes ?? []) as string[];
    const turns: ChatTurn[] = [];
    let current: ChatTurn | null = null;
    const nextTime = () => times[turns.length] ?? row.updatedAt.toISOString();
    for (const m of transcript) {
      if (m.role === 'user' && typeof m.content === 'string') {
        if (current) {
          current.at = nextTime();
          turns.push(current);
        }
        current = null;
        turns.push({ role: 'user', text: m.content, drafts: [], lookedAt: [], at: nextTime() });
        continue;
      }
      if (m.role !== 'assistant' || typeof m.content === 'string') continue;
      current ??= { role: 'assistant', text: '', drafts: [], lookedAt: [], at: '' };
      const text = textOf(m.content as Block[]);
      if (text) current.text = current.text ? `${current.text}\n\n${text}` : text;
      for (const b of m.content as Block[]) {
        if (b.type !== 'tool_use') continue;
        if (b.name === PREPARE_DRAFT) {
          const d: Draft | null = this.tools.draftFrom(b.input);
          if (d) current.drafts.push(d);
        } else {
          const label = this.tools.label(b.name, b.input);
          if (label && !current.lookedAt.includes(label)) current.lookedAt.push(label);
        }
      }
    }
    if (current) {
      current.at = nextTime();
      turns.push(current);
    }
    for (const t of turns) if (t.role === 'assistant' && !t.text && !t.drafts.length) t.text = "Sorry, I couldn't come up with an answer to that. Try asking in a different way.";
    return { id: row.id, title: row.title, updatedAt: row.updatedAt.toISOString(), turns };
  }
}

function titleFrom(message: string): string {
  const oneLine = message.replace(/\s+/g, ' ').trim();
  return oneLine.length > 70 ? `${oneLine.slice(0, 67)}…` : oneLine;
}
