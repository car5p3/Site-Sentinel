import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { resolve } from "node:path";
import { AdminModule } from "./admin/admin.module";
import { AuthModule } from "./auth/auth.module";
import { validateEnvironment } from "./config/environment";
import { HealthModule } from "./health/health.module";
import { WorkspacesModule } from "./workspaces/workspaces.module";
import { WebsitesModule } from "./websites/websites.module";
import { StorageModule } from "./storage/storage.module";
import { InternalWorkerModule } from "./internal/internal-worker.module";
import { VisualCapturesModule } from "./visual-captures/visual-captures.module";

@Module({
  imports: [
    ConfigModule.forRoot({ envFilePath: resolve(process.cwd(), "../../.env"), isGlobal: true, validate: validateEnvironment }),
    AuthModule,
    WorkspacesModule,
    WebsitesModule,
    StorageModule,
    VisualCapturesModule,
    InternalWorkerModule,
    AdminModule,
    HealthModule,
  ],
})
export class AppModule {}
