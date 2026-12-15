const express = require("express");
const path = require("path");
const helmet = require("helmet");
const cors = require("cors");
const rateLimit = require("express-rate-limit");
const config = require("../config/config");

module.exports = (app) => {
  // One proxy (nginx) in front: req.ip is the player's address, not 127.0.0.1 for everyone.
  app.set("trust proxy", 1);
  app.use(helmet());
  app.use(cors());
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: true, limit: "1mb" }));

  // Rate limiting for API routes (keyed by userId to avoid shared-IP collisions on mobile carriers)
  app.use(
    "/api",
    rateLimit({
      windowMs: 60 * 1000,
      max: 100,
      keyGenerator: (req) => {
        // Try body.userId (POST requests), then extract userId from URL path segments (GET requests like /api/friends/list/:userId)
        if (req.body?.userId) return req.body.userId;
        // Match MongoDB ObjectId pattern in path (24 hex chars)
        const match = req.path.match(/\/([a-f0-9]{24})(?:\/|$)/);
        if (match) return match[1];
        if (typeof req.query?.userId === "string" && req.query.userId) return req.query.userId;
        return rateLimit.ipKeyGenerator(req.ip);
      },
      // AdMob's reward callbacks all come from Google's few IPs; their signature guards them instead.
      skip: (req) => req.path === "/coins/admob-ssv",
      standardHeaders: true,
      legacyHeaders: false,
    }),
  );

  // Serve uploaded files. Upload filenames are unique per file, so contents at a
  // given URL never change — cache aggressively for fast repeat loads on mobile.
  app.use(
    "/uploads",
    // Public images; helmet's default same-origin CORP blocks the admin dashboard (another origin)
    (req, res, next) => {
      res.set("Cross-Origin-Resource-Policy", "cross-origin");
      next();
    },
    express.static(path.join(process.cwd(), "uploads"), {
      maxAge: "30d",
      immutable: true,
    }),
  );

  // الحلة content packs: versioned files never change; manifest.json is re-checked every time.
  if (config.hellaEnabled) {
    app.use(
      "/hella-packs",
      (req, res, next) => {
        res.set("Cross-Origin-Resource-Policy", "cross-origin");
        // The game WebView loads these from a file:// page.
        res.set("Access-Control-Allow-Origin", "*");
        next();
      },
      express.static(config.hellaPacksDir, {
        maxAge: "365d",
        immutable: true,
        dotfiles: "ignore",
        setHeaders: (res, file) => {
          if (path.basename(file) === "manifest.json") res.set("Cache-Control", "no-cache");
        },
      }),
    );
  }

  // Health check endpoint
  app.get("/health", (req, res) => res.sendStatus(200));
};
