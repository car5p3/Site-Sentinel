import "reflect-metadata";
import { ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { json, raw, urlencoded } from "express";
import { sessionCookieName } from "./auth/auth.constants";
import { AppModule } from "./app.module";
import { installHttpHardening, shouldExposeApiDocs } from "./security/http-hardening";

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
  app.enableShutdownHooks();
  const config = app.get(ConfigService);
  const trustProxyHops = config.get<number>("API_TRUST_PROXY_HOPS", 0);
  if (trustProxyHops > 0) app.set("trust proxy", trustProxyHops);
  installHttpHardening(app, config.get<string>("NODE_ENV") === "production");
  app.setGlobalPrefix("api/v1");
  app.use("/api/v1/internal/worker/visual-captures", raw({ type: "application/octet-stream", limit: "21mb" }));
  app.use(json({ limit: "100kb", strict: true }));
  app.use(urlencoded({ extended: false, limit: "100kb", parameterLimit: 100 }));
  app.enableCors({ origin: config.get<string>("WEB_ORIGIN"), credentials: true });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  const swagger = new DocumentBuilder()
    .setTitle("SiteSentinel API")
    .setDescription("SiteSentinel application API")
    .setVersion("0.1.0")
    .addCookieAuth(sessionCookieName(config.get<string>("NODE_ENV") === "production"), { type: "apiKey", in: "cookie" }, "site-session")
    .build();
  if (shouldExposeApiDocs(config.get<string>("NODE_ENV"))) {
    SwaggerModule.setup("api/docs", app, SwaggerModule.createDocument(app, swagger));
  }
  await app.listen(config.get<number>("API_PORT", 4000), config.get<string>("API_HOST", "0.0.0.0"));
}
void bootstrap();
