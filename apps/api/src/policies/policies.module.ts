import { Module } from '@nestjs/common';
import { FileStorageService } from '../forms/file-storage.service';
import { MyPoliciesController, PoliciesController } from './policies.controller';
import { PoliciesService } from './policies.service';

@Module({ providers: [PoliciesService, FileStorageService], controllers: [PoliciesController, MyPoliciesController] })
export class PoliciesModule {}
