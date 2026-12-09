import { GoogleGenAI } from "@google/genai";
import { Router } from "express";
import { getGeminiKey } from "../../config/env.ts";

export const chatRouter = Router();

const env = getGeminiKey();
const apiKey = env.gemini_api_key;
const model = env.gemini_model;

if (!apiKey || !model) {
    throw new Error("GEMINI_API_KEY and GEMINI_AI_MODEL must be set.");
}

const ai = new GoogleGenAI({ apiKey });

chatRouter.get('/general', async (req, res) => {

    const interactions = await ai.interactions.create({
        model,
        input: 'explain in one line: how tomato becomes red'
    })

    console.log(interactions.output_text)

    res.send({
        message: interactions.output_text
    })
})

chatRouter.post('/general', async (req, res) => {
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';

    if (!message) {
        res.status(400).send({ error: { message: 'Message is required.' } });
        return;
    }

    const interaction = await ai.interactions.create({
        model,
        input: message,
    });

    console.log('chat post res', interaction.output_text)

    res.send({
        message: interaction.output_text,
    });
});

chatRouter.get("/stream", async (req, res) => {
    res.setHeader("Content-Type", "text/plain");

    const stream = await ai.interactions.create({
        model,
        input: 'explain in one line: potato fries good for health or not',
        stream: true
    })

    for await (const event of stream) {
        console.log(event);
    }

    console.log("Streaming completed!");

    res.end();
});
