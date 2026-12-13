-- CreateEnum
CREATE TYPE "CourseStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "VideoSource" AS ENUM ('NONE', 'UPLOAD', 'LINK');

-- CreateTable
CREATE TABLE "TrainingCourse" (
    "id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT NOT NULL DEFAULT 'Cleaning procedures',
    "status" "CourseStatus" NOT NULL DEFAULT 'DRAFT',
    "requiredForEveryone" BOOLEAN NOT NULL DEFAULT false,
    "requiredRoles" "Role"[] DEFAULT ARRAY[]::"Role"[],
    "dueDate" DATE,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TrainingCourse_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrainingCourseGroup" (
    "courseId" UUID NOT NULL,
    "groupId" UUID NOT NULL,

    CONSTRAINT "TrainingCourseGroup_pkey" PRIMARY KEY ("courseId","groupId")
);

-- CreateTable
CREATE TABLE "TrainingCourseUser" (
    "courseId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrainingCourseUser_pkey" PRIMARY KEY ("courseId","userId")
);

-- CreateTable
CREATE TABLE "TrainingLesson" (
    "id" UUID NOT NULL,
    "courseId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "videoSource" "VideoSource" NOT NULL DEFAULT 'NONE',
    "videoKey" TEXT,
    "videoMime" TEXT,
    "videoSizeBytes" BIGINT,
    "videoFileName" TEXT,
    "videoUrl" TEXT,
    "quiz" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TrainingLesson_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrainingLessonCompletion" (
    "userId" UUID NOT NULL,
    "lessonId" UUID NOT NULL,
    "quizCorrect" INTEGER,
    "quizTotal" INTEGER,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "completedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrainingLessonCompletion_pkey" PRIMARY KEY ("userId","lessonId")
);

-- CreateIndex
CREATE INDEX "TrainingCourse_status_idx" ON "TrainingCourse"("status");

-- CreateIndex
CREATE INDEX "TrainingCourseGroup_groupId_idx" ON "TrainingCourseGroup"("groupId");

-- CreateIndex
CREATE INDEX "TrainingCourseUser_userId_idx" ON "TrainingCourseUser"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "TrainingLesson_videoKey_key" ON "TrainingLesson"("videoKey");

-- CreateIndex
CREATE INDEX "TrainingLesson_courseId_position_idx" ON "TrainingLesson"("courseId", "position");

-- CreateIndex
CREATE INDEX "TrainingLessonCompletion_lessonId_idx" ON "TrainingLessonCompletion"("lessonId");

-- AddForeignKey
ALTER TABLE "TrainingCourseGroup" ADD CONSTRAINT "TrainingCourseGroup_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "TrainingCourse"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingCourseGroup" ADD CONSTRAINT "TrainingCourseGroup_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "ContractGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingCourseUser" ADD CONSTRAINT "TrainingCourseUser_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "TrainingCourse"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingCourseUser" ADD CONSTRAINT "TrainingCourseUser_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingLesson" ADD CONSTRAINT "TrainingLesson_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "TrainingCourse"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingLessonCompletion" ADD CONSTRAINT "TrainingLessonCompletion_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingLessonCompletion" ADD CONSTRAINT "TrainingLessonCompletion_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "TrainingLesson"("id") ON DELETE CASCADE ON UPDATE CASCADE;
