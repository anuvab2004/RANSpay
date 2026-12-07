import { NextFunction, Request, Response } from "express";
import { AuthError } from "../services/authService";
import { logEvent } from "../utils/logger";

export function errorHandler(
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AuthError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }

  logEvent("error", "Unhandled backend error", {
    name: err.name,
    message: err.message,
  });

  res.status(500).json({ error: "Internal server error" });
}
