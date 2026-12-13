import { z } from 'zod';
import type { Role } from './roles';

/**
 * The Claude assistant for managers: answering questions, drafting messages and the daily brief.
 * Prices are Anthropic's published US dollar rates per million "tokens" (about 750 words).
 */

/** Who can use the assistant. */
export const ASSISTANT_ROLES: readonly Role[] = ['OWNER', 'ADMIN', 'SUPERVISOR'];

export const ASSISTANT_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'] as const;
export type AssistantModel = (typeof ASSISTANT_MODELS)[number];

export const ASSISTANT_MODEL_INFO: Record<
  AssistantModel,
  { label: string; help: string; inputPerMillion: number; outputPerMillion: number; cacheReadPerMillion: number; cacheWritePerMillion: number }
> = {
  'claude-opus-5-5': {
    label: 'Claude Opus 5.5 (recommended)',
    help: 'Most capable. Best judgement for briefs and tricky questions.',
    inputPerMillion: 4,
    outputPerMillion: 20,
    cacheReadPerMillion: 0.2,
    cacheWritePerMillion: 5,
  },
  'claude-sonnet-5-5': {
    label: 'Claude Sonnet 5.5',
    help: 'Fast and capable at about half the price of Opus.',
    inputPerMillion: 2,
    outputPerMillion: 10,
    cacheReadPerMillion: 0.1,
    cacheWritePerMillion: 2.5,
  },
  'claude-haiku-5-5': {
    label: 'Claude Haiku 5.5',
    help: 'Cheapest and quickest. Fine for simple drafting.',
    inputPerMillion: 0.1,
    outputPerMillion: 0.5,
    cacheReadPerMillion: 0.01,
    cacheWritePerMillion: 0.125,
  },
};

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/** What a call cost in US dollars. */
export function usageCostUsd(model: AssistantModel, u: TokenUsage): number {
  const p = ASSISTANT_MODEL_INFO[model];
  return (
    (u.inputTokens * p.inputPerMillion +
      u.outputTokens * p.outputPerMillion +
      u.cacheReadTokens * p.cacheReadPerMillion +
      u.cacheWriteTokens * p.cacheWritePerMillion) /
    1_000_000
  );
}

export const ASSISTANT_FEATURES = ['CHAT', 'DRAFT', 'BRIEF'] as const;
export type AssistantFeature = (typeof ASSISTANT_FEATURES)[number];
export const ASSISTANT_FEATURE_LABELS: Record<AssistantFeature, string> = {
  CHAT: 'Questions and requests',
  DRAFT: 'Message drafting',
  BRIEF: 'Daily briefs',
};

// ---------------- Settings ----------------

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 06:30');

export const assistantSettingsSchema = z
  .object({
    enabled: z.boolean(),
    model: z.enum(ASSISTANT_MODELS),
    /** The most the assistant may spend in a calendar month, in US dollars. */
    monthlyBudgetUsd: z.number().min(0).max(5000),
    /** When the daily brief is prepared each morning (Canberra time). */
    briefTime: hhmm,
    briefWeekdaysOnly: z.boolean(),
    /** A new Anthropic API key. Leave out to keep the current one. Never sent back. */
    apiKey: z
      .string()
      .trim()
      .regex(/^sk-ant-[A-Za-z0-9_-]{10,300}$/, 'That doesn\'t look like an Anthropic API key (they start with "sk-ant-")')
      .optional(),
    clearApiKey: z.boolean().optional(),
  })
  .strict();
export type AssistantSettingsInput = z.infer<typeof assistantSettingsSchema>;

export type ApiKeySource = 'SERVER' | 'APP' | 'NONE';

export interface AssistantSettings {
  enabled: boolean;
  model: AssistantModel;
  monthlyBudgetUsd: number;
  briefTime: string;
  briefWeekdaysOnly: boolean;
  /** SERVER: set by whoever runs the server (wins over the app setting). APP: pasted in here. */
  keySource: ApiKeySource;
  /** Last four characters of the key, so you can tell which key is in use. */
  keyHint: string | null;
}

export const DEFAULT_ASSISTANT_SETTINGS: Omit<AssistantSettings, 'keySource' | 'keyHint'> = {
  enabled: true,
  model: 'claude-opus-5-5',
  monthlyBudgetUsd: 50,
  briefTime: '06:30',
  briefWeekdaysOnly: true,
};

export type AssistantAvailability = 'READY' | 'NOT_SET_UP' | 'TURNED_OFF' | 'OVER_BUDGET';

export interface AssistantStatus {
  availability: AssistantAvailability;
  model: AssistantModel;
  spentThisMonthUsd: number;
  monthlyBudgetUsd: number;
}

export interface AssistantUsageReport {
  month: string;
  totalUsd: number;
  budgetUsd: number;
  calls: number;
  byFeature: { feature: AssistantFeature; calls: number; costUsd: number }[];
  byPerson: { userId: string | null; name: string; calls: number; costUsd: number }[];
}

// ---------------- Drafting ----------------

export const DRAFT_KINDS = ['ANNOUNCEMENT', 'MESSAGE', 'CLIENT_EMAIL', 'OTHER'] as const;
export type DraftKind = (typeof DRAFT_KINDS)[number];
export const DRAFT_KIND_LABELS: Record<DraftKind, string> = {
  ANNOUNCEMENT: 'Announcement to staff',
  MESSAGE: 'Chat message to a person or group',
  CLIENT_EMAIL: 'Email to a client (school or centre)',
  OTHER: 'Something else',
};

export const DRAFT_TONES = ['FRIENDLY', 'PROFESSIONAL', 'FIRM', 'URGENT', 'APOLOGETIC'] as const;
export type DraftTone = (typeof DRAFT_TONES)[number];
export const DRAFT_TONE_LABELS: Record<DraftTone, string> = {
  FRIENDLY: 'Friendly',
  PROFESSIONAL: 'Professional',
  FIRM: 'Firm but fair',
  URGENT: 'Urgent',
  APOLOGETIC: 'Apologetic',
};

export const DRAFT_LENGTHS = ['SHORT', 'MEDIUM', 'LONG'] as const;
export type DraftLength = (typeof DRAFT_LENGTHS)[number];

export const draftRequestSchema = z.object({
  kind: z.enum(DRAFT_KINDS),
  tone: z.enum(DRAFT_TONES).default('FRIENDLY'),
  length: z.enum(DRAFT_LENGTHS).default('SHORT'),
  /** Who it is for, in your words ("all cleaners at Belconnen", "the principal at Gold Creek"). */
  audience: z.string().trim().max(300).optional(),
  /** What you want to say: rough notes are fine. */
  points: z.string().trim().min(3, 'Tell the assistant what you want to say').max(4000),
  /** Text you've already written, to be improved instead of starting again. */
  existingText: z.string().trim().max(8000).optional(),
});
export type DraftRequest = z.infer<typeof draftRequestSchema>;

export interface Draft {
  kind: DraftKind;
  /** Announcements and emails get a title or subject line. */
  title: string | null;
  body: string;
  /** Anything the manager should check before sending (for example a date that wasn't given). */
  checkBefore: string[];
}

// ---------------- Questions and requests (chat) ----------------

export const chatRequestSchema = z.object({
  conversationId: z.string().uuid().optional(),
  message: z.string().trim().min(1, 'Type a question or request').max(4000),
});
export type ChatRequest = z.infer<typeof chatRequestSchema>;

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
  drafts: Draft[];
  /** What the assistant looked up to answer ("Looked at shifts for 9–13 Dec"). */
  lookedAt: string[];
  at: string;
}

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: string;
}

export interface Conversation extends ConversationSummary {
  turns: ChatTurn[];
}

// ---------------- Daily brief ----------------

export const BRIEF_CATEGORIES = ['ATTENDANCE', 'ROSTER', 'TIMESHEETS', 'QUALITY', 'PEOPLE', 'COMMUNICATION', 'TRAINING', 'POLICIES'] as const;
export type BriefCategory = (typeof BRIEF_CATEGORIES)[number];
export const BRIEF_CATEGORY_LABELS: Record<BriefCategory, string> = {
  ATTENDANCE: 'Attendance',
  ROSTER: 'Roster',
  TIMESHEETS: 'Timesheets',
  QUALITY: 'Cleaning quality',
  PEOPLE: 'People',
  COMMUNICATION: 'Messages and announcements',
  TRAINING: 'Training',
  POLICIES: 'Policies',
};

export type Severity = 'HIGH' | 'MEDIUM' | 'LOW';

/** One thing that needs following up. Worked out from the records, not by the AI. */
export interface AttentionItem {
  category: BriefCategory;
  severity: Severity;
  title: string;
  detail: string | null;
  /** Page in the app where it can be dealt with. */
  link: string | null;
}

export interface BriefFacts {
  date: string;
  scope: 'ALL' | 'MY_GROUPS';
  items: AttentionItem[];
  /** Plain counts for context ("38 shifts yesterday, 36 attended"). */
  stats: { label: string; value: string }[];
}

export type BriefAiStatus = 'OK' | 'NOT_SET_UP' | 'TURNED_OFF' | 'OVER_BUDGET' | 'FAILED';

export interface DailyBrief {
  id: string;
  date: string;
  generatedAt: string;
  facts: BriefFacts;
  /** Claude's written summary (simple Markdown). Null when the AI wasn't available. */
  summary: string | null;
  aiStatus: BriefAiStatus;
}

export const briefQuerySchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });
