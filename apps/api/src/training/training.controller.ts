import { BadRequestException, Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  completeLessonSchema,
  courseInputSchema,
  courseUpdateSchema,
  lessonInputSchema,
  lessonOrderSchema,
  lessonUpdateSchema,
  VIDEO_MIME_TYPES,
  type CompleteLessonInput,
  type CourseInput,
  type CourseUpdate,
  type LessonInput,
  type LessonUpdate,
} from '@enviro/shared';
import { z } from 'zod';
import { CurrentAuth, Public, Roles, type AuthContext } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { FileStorageService } from '../forms/file-storage.service';
import { TrainingService } from './training.service';

const STAFF = ['OWNER', 'ADMIN', 'SUPERVISOR', 'TEAM_LEADER', 'CLEANER'] as const;
const MANAGERS = ['OWNER', 'ADMIN', 'SUPERVISOR', 'TEAM_LEADER'] as const;
const EDITORS = ['OWNER', 'ADMIN'] as const;
const videoQuery = z.object({ t: z.string().min(10).max(2000) });
const uploadHeaders = z.object({
  'content-type': z.string().refine((t) => [...VIDEO_MIME_TYPES, 'application/octet-stream'].includes(t.split(';')[0].trim().toLowerCase()), 'Upload an MP4, MOV or WebM video'),
  'content-length': z.coerce.number().int().positive().optional(),
  'x-file-name': z.string().max(500).optional(),
});

/** Building training courses and seeing who has done them. */
@Controller('training')
export class TrainingController {
  constructor(
    private readonly training: TrainingService,
    private readonly files: FileStorageService,
  ) {}

  @Get('courses')
  @Roles(...MANAGERS)
  list() {
    return this.training.list();
  }

  @Post('starter-courses')
  @Roles(...EDITORS)
  starters(@CurrentAuth() auth: AuthContext, @Req() req: Request) {
    return this.training.addStarters(auth, req.ip ?? null);
  }

  @Post('courses')
  @Roles(...EDITORS)
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(courseInputSchema)) body: CourseInput, @Req() req: Request) {
    return this.training.create(auth, body, req.ip ?? null);
  }

  @Get('courses/:id')
  @Roles(...MANAGERS)
  get(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.training.get(id);
  }

  @Patch('courses/:id')
  @Roles(...EDITORS)
  update(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(courseUpdateSchema)) body: CourseUpdate, @Req() req: Request) {
    return this.training.update(auth, id, body, req.ip ?? null);
  }

  @Delete('courses/:id')
  @HttpCode(204)
  @Roles(...EDITORS)
  remove(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: Request) {
    return this.training.remove(auth, id, req.ip ?? null);
  }

  @Get('courses/:id/progress')
  @Roles(...MANAGERS)
  progress(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.training.progress(auth, id);
  }

  @Post('courses/:id/lessons')
  @Roles(...EDITORS)
  addLesson(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(lessonInputSchema)) body: LessonInput, @Req() req: Request) {
    return this.training.addLesson(auth, id, body, req.ip ?? null);
  }

  @Put('courses/:id/lesson-order')
  @Roles(...EDITORS)
  reorder(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(lessonOrderSchema)) body: z.infer<typeof lessonOrderSchema>, @Req() req: Request) {
    return this.training.reorder(auth, id, body.lessonIds, req.ip ?? null);
  }

  @Patch('lessons/:id')
  @Roles(...EDITORS)
  updateLesson(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(lessonUpdateSchema)) body: LessonUpdate, @Req() req: Request) {
    return this.training.updateLesson(auth, id, body, req.ip ?? null);
  }

  @Delete('lessons/:id')
  @HttpCode(204)
  @Roles(...EDITORS)
  removeLesson(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: Request) {
    return this.training.removeLesson(auth, id, req.ip ?? null);
  }

  /** The video file is sent as the raw request body (not JSON), so large files stream straight to storage. */
  @Put('lessons/:id/video')
  @Roles(...EDITORS)
  uploadVideo(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Headers() headers: Record<string, string>, @Req() req: Request) {
    const h = new ZodPipe(uploadHeaders).transform(headers);
    let fileName: string | null = null;
    try {
      fileName = h['x-file-name'] ? decodeURIComponent(h['x-file-name']) : null;
    } catch {
      throw new BadRequestException('Bad file name');
    }
    return this.training.uploadVideo(auth, id, req, h['content-length'] ?? null, fileName, req.ip ?? null);
  }

  @Delete('lessons/:id/video')
  @Roles(...EDITORS)
  removeVideo(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: Request) {
    return this.training.removeVideo(auth, id, req.ip ?? null);
  }

  @Get('lessons/:id/video-link')
  @Roles(...STAFF)
  videoLink(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.training.videoLink(auth, id);
  }

  /**
   * Plays an uploaded video. Public because a video player can't send the sign-in header;
   * instead the address carries a short-lived link made just for that person and video.
   * Supports "range" requests so staff can skip ahead and phones only download what they watch.
   */
  @Public()
  @Get('videos/:id')
  async video(@Param('id', new ParseUUIDPipe()) id: string, @Query(new ZodPipe(videoQuery)) q: z.infer<typeof videoQuery>, @Req() req: Request, @Res() res: Response) {
    const { key, mime } = await this.training.videoForToken(id, q.t);
    const size = await this.files.size(key);
    res.setHeader('Content-Type', mime);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
    if (req.headers.range && !range) {
      res.status(416).setHeader('Content-Range', `bytes */${size}`).end();
      return;
    }
    let start = 0;
    let end = size - 1;
    if (range) {
      if (range[1] === '' && range[2] !== '') {
        start = Math.max(0, size - Number(range[2]));
      } else {
        start = Number(range[1]);
        if (range[2] !== '') end = Math.min(Number(range[2]), size - 1);
      }
      if (start > end || start >= size) {
        res.status(416).setHeader('Content-Range', `bytes */${size}`).end();
        return;
      }
      res.status(206).setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
    }
    res.setHeader('Content-Length', String(end - start + 1));
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = this.files.stream(key, start, end);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }
}

/** Staff doing their training. */
@Controller('me/training')
export class MyTrainingController {
  constructor(private readonly training: TrainingService) {}

  @Get()
  @Roles(...STAFF)
  mine(@CurrentAuth() auth: AuthContext) {
    return this.training.myTraining(auth);
  }

  @Get('courses/:id')
  @Roles(...STAFF)
  course(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.training.learnerCourse(auth, id);
  }

  @Post('lessons/:id/complete')
  @HttpCode(200)
  @Roles(...STAFF)
  complete(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(completeLessonSchema)) body: CompleteLessonInput) {
    return this.training.completeLesson(auth, id, body);
  }
}
