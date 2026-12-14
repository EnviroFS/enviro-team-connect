import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { FormsModule } from '../forms/forms.module';
import { MyTrainingController, TrainingController } from './training.controller';
import { TrainingService } from './training.service';

@Module({
  imports: [JwtModule.register({}), FormsModule],
  providers: [TrainingService],
  controllers: [TrainingController, MyTrainingController],
  exports: [TrainingService],
})
export class TrainingModule {}
