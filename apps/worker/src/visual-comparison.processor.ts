import { Injectable, Logger } from "@nestjs/common";
import { Job } from "bullmq";
import type { VisualComparisonWorkPayload } from "@sitesentinel/shared-types";
import { VisualCaptureProcessor } from "./visual-capture.processor";

@Injectable()
export class VisualComparisonProcessor {
  private readonly logger = new Logger(VisualComparisonProcessor.name);

  constructor(private readonly visualCaptureProcessor: VisualCaptureProcessor) {}

  async process(job: Job<VisualComparisonWorkPayload>): Promise<Awaited<ReturnType<VisualCaptureProcessor["processComparison"]>>> {
    this.logger.log(JSON.stringify({
      event: "visual_comparison_job_started",
      monitoringJobId: job.data.monitoringJobId,
      screenshotId: job.data.screenshotId,
      attempt: job.attemptsMade + 1,
    }));
    const result = await this.visualCaptureProcessor.processComparison(job.data);
    this.logger.log(JSON.stringify({
      event: "visual_comparison_job_completed",
      monitoringJobId: job.data.monitoringJobId,
      screenshotId: job.data.screenshotId,
    }));
    return result;
  }
}
