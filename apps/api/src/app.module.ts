import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AssistantModule } from './assistant/assistant.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { AuthGuard } from './common/auth.guard';
import { DemoModule } from './demo/demo.module';
import { CustomFieldsModule } from './custom-fields/custom-fields.module';
import { FormsModule } from './forms/forms.module';
import { GroupsModule } from './groups/groups.module';
import { MessagesModule } from './messages/messages.module';
import { HealthController } from './health.controller';
import { MailModule } from './mail/mail.module';
import { PoliciesModule } from './policies/policies.module';
import { PortalModule } from './portal/portal.module';
import { PrismaModule } from './prisma/prisma.module';
import { RosterModule } from './roster/roster.module';
import { SitesModule } from './sites/sites.module';
import { TimeclockModule } from './timeclock/timeclock.module';
import { TrainingModule } from './training/training.module';
import { TimesheetsModule } from './timesheets/timesheets.module';
import { UsersModule } from './users/users.module';
import { XeroModule } from './xero/xero.module';

@Module({
  imports: [
    ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', limit: 120, ttl: 60_000 }],
      skipIf: () => process.env.DISABLE_RATE_LIMIT === 'true',
    }),
    PrismaModule,
    AuditModule,
    AuthModule,
    CustomFieldsModule,
    GroupsModule,
    UsersModule,
    SitesModule,
    XeroModule,
    RosterModule,
    TimeclockModule,
    TimesheetsModule,
    FormsModule,
    TrainingModule,
    MessagesModule,
    PoliciesModule,
    AssistantModule,
    MailModule,
    PortalModule,
    DemoModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
