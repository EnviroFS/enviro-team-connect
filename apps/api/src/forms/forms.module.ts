import { Module } from '@nestjs/common';
import { FileStorageService } from './file-storage.service';
import { FormsController, SubmissionsController } from './forms.controller';
import { FormsService } from './forms.service';
import { SubmissionsService } from './submissions.service';

@Module({ providers: [FormsService, SubmissionsService, FileStorageService], controllers: [FormsController, SubmissionsController], exports: [FileStorageService, SubmissionsService] })
export class FormsModule {}
