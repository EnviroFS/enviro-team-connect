import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import {
  BUSINESS_TZ,
  DRAFT_KIND_LABELS,
  DRAFT_TONE_LABELS,
  dateKey,
  timeKey,
  type Draft,
  type DraftKind,
  type DraftRequest,
  type Role,
} from '@enviro/shared';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { ClaudeService, textOf } from './claude.service';
import { longDate } from './brief.service';
import { COMPANY_CONTEXT, DRAFT_INSTRUCTIONS, managerContext } from './prompts';

const LENGTH_WORDS = { SHORT: 'about 40–80 words', MEDIUM: 'about 100–180 words', LONG: 'up to about 300 words' };

const draftOutput = z.object({ title: z.string().nullable(), body: z.string().min(1), checkBefore: z.array(z.string()) });
const draftJsonSchema = {
  type: 'object',
  properties: {
    title: { type: ['string', 'null'] },
    body: { type: 'string' },
    checkBefore: { type: 'array', items: { type: 'string' } },
  },
  required: ['title', 'body', 'checkBefore'],
  additionalProperties: false,
};

/** Writes announcements, chat messages and client emails for a manager to check and send. */
@Injectable()
export class DraftService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly claude: ClaudeService,
  ) {}

  async draft(userId: string, role: Role, input: DraftRequest): Promise<Draft> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { firstName: true, lastName: true } });
    const now = new Date();
    const request = [
      `Type: ${DRAFT_KIND_LABELS[input.kind]}`,
      `Tone: ${DRAFT_TONE_LABELS[input.tone]}`,
      `Length: ${LENGTH_WORDS[input.length]}`,
      input.audience ? `For: ${input.audience}` : null,
      `What to say (the manager's notes):\n${input.points}`,
      input.existingText ? `Improve this text the manager already wrote, keeping their meaning:\n${input.existingText}` : null,
    ]
      .filter(Boolean)
      .join('\n\n');
    const response = await this.claude.create('DRAFT', userId, {
      max_tokens: 16000,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: draftJsonSchema } },
      system: [
        { type: 'text', text: COMPANY_CONTEXT, cache_control: { type: 'ephemeral' } },
        {
          type: 'text',
          text: `${managerContext({ ...user, role, scopeAll: true, today: longDate(dateKey(now)), nowTime: timeKey(now, BUSINESS_TZ) })}\n\n${DRAFT_INSTRUCTIONS}`,
        },
      ],
      messages: [{ role: 'user', content: request }],
    });
    return parseDraft(input.kind, textOf(response.content), response.stop_reason);
  }
}

export function parseDraft(kind: DraftKind, text: string, stopReason: string | null): Draft {
  if (stopReason === 'refusal') {
    throw new ServiceUnavailableException({ statusCode: 503, code: 'ASSISTANT_DECLINED', message: "Claude wasn't able to write that one. Try rewording your notes." });
  }
  let parsed: z.infer<typeof draftOutput>;
  try {
    parsed = draftOutput.parse(JSON.parse(text));
  } catch {
    throw new ServiceUnavailableException({ statusCode: 503, code: 'ASSISTANT_FAILED', message: "Claude's draft came back incomplete. Please try again." });
  }
  return { kind, title: parsed.title?.trim() || null, body: parsed.body.trim(), checkBefore: parsed.checkBefore.map((c) => c.trim()).filter(Boolean) };
}
