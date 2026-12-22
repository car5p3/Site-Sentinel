import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { PrismaModule } from "@sitesentinel/database";
import { resolve } from "node:path";
import { WorkerRuntime } from "./worker.runtime";
import { VisualCaptureProcessor } from "./visual-capture.processor";
import { VisualComparisonEventsPublisher } from "./visual-comparison-events.publisher";

@Module({
  imports: [
    ConfigModule.forRoot({ envFilePath: resolve(process.cwd(), "../../.env"), isGlobal: true }),
    PrismaModule,
  ],
  providers: [WorkerRuntime, VisualCaptureProcessor, VisualComparisonEventsPublisher],
})
export class WorkerModule {}
