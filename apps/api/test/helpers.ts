import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { PrismaClient, type Role } from '@prisma/client';
import { authenticator } from 'otplib';
import request from 'supertest';
import { createApp } from '../src/app.factory';
import { hashPassword } from '../src/auth/password';

export const PASSWORD = 'correct-horse-battery';

export async function bootApp(): Promise<{ app: INestApplication; prisma: PrismaClient; http: () => ReturnType<typeof request> }> {
  const app = await createApp();
  await app.init();
  const prisma = new PrismaClient();
  return { app, prisma, http: () => request(app.getHttpServer()) };
}

export async function resetDb(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRawUnsafe('TRUNCATE "EmailLog", "ClientContact", "PortalRead", "PortalItem", "PortalFile", "PortalMessage", "AssistantUsage", "AssistantConversation", "DailyBrief", "PolicySignoff", "PolicyVersion", "PolicyDocument", "TrainingLessonCompletion", "TrainingLesson", "TrainingCourseUser", "TrainingCourseGroup", "TrainingCourse", "AnnouncementRead", "AnnouncementGroup", "Announcement", "Message", "ConversationMember", "Conversation", "FormAttachment", "FormSubmission", "FormAssignment", "FormTemplate", "TimeBreak", "TimeEntry", "Shift", "PublicHoliday", "Setting", "AuditLog", "OneTimeToken", "Session", "ContractGroupMember", "ContractGroupSite", "ContractGroup", "Site", "CustomFieldDefinition", "XeroConnection", "XeroOAuthState", "User" CASCADE');
}

let cachedHash: string | undefined;
export async function createUser(
  prisma: PrismaClient,
  email: string,
  role: Role,
  extra: Partial<{ status: 'ACTIVE' | 'INVITED' | 'SUSPENDED'; customFields: Record<string, unknown>; employmentType: 'FULL_TIME' | 'PART_TIME' | 'CASUAL' | 'CONTRACTOR' }> = {},
) {
  cachedHash ??= await hashPassword(PASSWORD);
  return prisma.user.create({
    data: {
      email,
      firstName: email.split('@')[0],
      lastName: 'Test',
      role,
      status: extra.status ?? 'ACTIVE',
      passwordHash: cachedHash,
      customFields: (extra.customFields ?? {}) as object,
      employmentType: extra.employmentType,
    },
  });
}

export async function signIn(http: () => ReturnType<typeof request>, email: string): Promise<string> {
  const res = await http().post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
  return res.body.accessToken as string;
}

/** Signs in a manager and turns on two-factor, returning a fully-verified access token. */
export async function signInWithMfa(http: () => ReturnType<typeof request>, email: string) {
  const login = await http().post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
  const token = login.body.accessToken as string;
  const setup = await http().post('/api/auth/mfa/setup').set('Authorization', `Bearer ${token}`).expect(200);
  const secret = setup.body.secret as string;
  const enabled = await http()
    .post('/api/auth/mfa/enable')
    .set('Authorization', `Bearer ${token}`)
    .send({ code: authenticator.generate(secret) })
    .expect(200);
  return { accessToken: enabled.body.accessToken as string, secret };
}

export function refreshCookie(res: request.Response): string | undefined {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  return raw?.find((c) => c.startsWith('etc_refresh='))?.split(';')[0];
}
