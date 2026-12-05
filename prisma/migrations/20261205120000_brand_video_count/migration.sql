-- Additive: video count per brand and per submission.
ALTER TABLE "Brand" ADD COLUMN "minVideos" INTEGER;
ALTER TABLE "TaskSubmission" ADD COLUMN "videoCount" INTEGER;

-- Mr.WOW video tasks need at least 3 videos in the folder (editable in Settings → Brands).
UPDATE "Brand" SET "minVideos" = 3 WHERE "name" = 'Mr.WOW' AND "minVideos" IS NULL;
