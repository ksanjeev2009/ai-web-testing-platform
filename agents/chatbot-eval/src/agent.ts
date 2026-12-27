/**
 * Agent 4 — AI Chatbot & Model Evaluation Agent class wrapper.
 */

import type {
  AdvisoryJudgeProvider,
  AgentDescriptor,
  ChatbotEvalInput,
  ChatbotEvalResult,
  SpecialistAgent,
} from "./types.js";
import { CHATBOT_EVAL_AGENT_DESCRIPTOR, runChatbotEvaluation } from "./runner/execute.js";

export class ChatbotEvalAgent implements SpecialistAgent<ChatbotEvalInput, ChatbotEvalResult> {
  readonly descriptor: AgentDescriptor = CHATBOT_EVAL_AGENT_DESCRIPTOR;
  private readonly advisoryJudge?: AdvisoryJudgeProvider;

  constructor(options?: { advisoryJudge?: AdvisoryJudgeProvider }) {
    this.advisoryJudge = options?.advisoryJudge;
  }

  async run(input: ChatbotEvalInput): Promise<ChatbotEvalResult> {
    return runChatbotEvaluation(input, { advisoryJudge: this.advisoryJudge });
  }
}
