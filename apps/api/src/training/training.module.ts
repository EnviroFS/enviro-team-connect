import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { FileStorageService } from '../forms/file-storage.service';
import { MyTrainingController, TrainingController } from './training.controller';
import { TrainingService } from './training.service';

@Module({
  imports: [JwtModule.register({})],
  providers: [TrainingService, FileStorageService],
  controllers: [TrainingController, MyTrainingController],
})
export class TrainingModule {}
