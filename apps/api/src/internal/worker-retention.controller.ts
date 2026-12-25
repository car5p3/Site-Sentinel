import { Controller, HttpCode, Post, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Public } from "../auth/decorators/public.decorator";
import { StorageRetentionService } from "../storage/storage-retention.service";
import { WorkerInternalGuard } from "./worker-internal.guard";

@ApiTags("internal worker retention")
@Controller("internal/worker/retention")
@UseGuards(WorkerInternalGuard)
export class WorkerRetentionController {
  constructor(private readonly retention: StorageRetentionService) {}

  @Post("storage")
  @HttpCode(200)
  @Public()
  @ApiOperation({ summary: "Run bounded private screenshot and orphan object retention cleanup" })
  storageCleanup() { return this.retention.runStorageCleanup(); }

  @Post("history")
  @HttpCode(200)
  @Public()
  @ApiOperation({ summary: "Remove terminal monitoring history older than the configured retention period" })
  historyCleanup() { return this.retention.runHistoryCleanup(); }
}
