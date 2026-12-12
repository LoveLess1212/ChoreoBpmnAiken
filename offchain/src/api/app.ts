import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { type EnactmentService, ServiceError } from "../service/enactmentService.js";
import { createCaseRouter } from "./routes/case.routes.js";
import { createTxRouter } from "./routes/tx.routes.js";

function isJsonSyntaxError(err: unknown): err is SyntaxError & { status: number } {
  return (
    err instanceof SyntaxError && "status" in err && (err as { status?: unknown }).status === 400
  );
}

/**
 * Creates the Express REST API application backed by `EnactmentService`.
 */
export function createApp(service: EnactmentService): Express {
  const app = express();

  app.use(express.json({ limit: "2mb" }));

  app.get("/api/health", (_req, res) => {
    res.status(200).json(service.getHealth());
  });

  app.use("/api/tx", createTxRouter(service));
  app.use("/api/cases", createCaseRouter(service));

  app.use((req, res) => {
    res.status(404).json({
      error: "NotFound",
      message: `Route ${req.method} ${req.originalUrl} not found`,
    });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ServiceError) {
      res.status(err.statusCode).json({
        error: err.name,
        message: err.message,
      });
      return;
    }

    if (isJsonSyntaxError(err)) {
      res.status(400).json({
        error: "InvalidJson",
        message: err.message,
      });
      return;
    }

    if (err instanceof Error) {
      res.status(400).json({
        error: err.name || "BadRequest",
        message: err.message,
      });
      return;
    }

    res.status(500).json({
      error: "InternalServerError",
      message: "An unexpected error occurred",
    });
  });

  return app;
}
