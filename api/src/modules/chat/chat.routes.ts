import { Router } from "express";

import { requireRole } from "../../middleware/require-role.ts";
import chatController from "./chat.controller.ts";
import { ai, geminiModel } from "./gemini.ts";

export const chatRouter = Router();

// The assistant is part of the signed-in dashboard. Session identity is used
// for scoped booking/payment lookups and is never read from the request body.
chatRouter.post(
  "/general",
  requireRole("PASSENGER", "OPERATOR", "ADMIN"),
  chatController.postGeneral
);

// Development demos kept from the original chat scaffold.
chatRouter.get("/general", async (req, res) => {
  const interactions = await ai.interactions.create({
    model: geminiModel,
    input: "explain in one line: how tomato becomes red",
  });

  res.send({
    message: interactions.output_text,
  });
});

chatRouter.get("/stream", async (req, res) => {
  res.setHeader("Content-Type", "text/plain");

  const stream = await ai.interactions.create({
    model: geminiModel,
    input: "explain in one line: potato fries good for health or not",
    stream: true,
  });

  for await (const event of stream) {
    console.log(event);
  }

  res.end();
});
