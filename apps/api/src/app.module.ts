import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { AuthGuard } from './common/auth.guard';
import { CustomFieldsModule } from './custom-fields/custom-fields.module';
import { GroupsModule } from './groups/groups.module';
import { HealthController } from './health.controller';
import { PrismaModule } from './prisma/prisma.module';
import { SitesModule } from './sites/sites.module';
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
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
