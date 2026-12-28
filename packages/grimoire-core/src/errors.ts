export const errorCodes = {
  invalidOrigin: [
    "此来源无权访问本地服务",
    "This origin cannot access the local service.",
  ],
  invalidJson: ["请求不是有效的 JSON", "The request is not valid JSON."],
  serviceError: [
    "服务暂时不可用，请检查 Agent 服务日志。",
    "Service unavailable. Check the Agent service logs.",
  ],
  invalidProvider: [
    "请检查名称、模型和 API 地址是否填写正确。",
    "Check the provider name, model, and API URL.",
  ],
  missingProvider: ["供应商不存在", "Provider not found."],
  malformedProviderConfig: [
    "供应商配置格式不正确",
    "Provider configuration is malformed.",
  ],
  modelListUnavailable: [
    "无法读取供应商模型列表，仍可使用已配置的模型。",
    "Could not load the provider's model list. The configured model remains available.",
  ],
  invalidMessages: [
    "消息格式不正确，或已超过 200 条消息，请新建聊天。",
    "Invalid messages or more than 200 messages. Start a new chat.",
  ],
  missingMessage: ["缺少用户消息", "A user message is required."],
  skillSelectionChanged: [
    "所选 Skill 已不可用或指向已变化，请重新选择。",
    "The selected Skill is no longer available. Select it again.",
  ],
  missingKey: [
    "请先在设置中为供应商填写 API Key。",
    "Add an API key for this provider in Settings first.",
  ],
  unsupportedThinking: [
    "当前模型不支持所选思考深度，请选择其他档位或切换模型。",
    "This model does not support the selected thinking level. Choose another level or model.",
  ],
  modelNotConfigured: [
    "该模型未配置在此供应商中。",
    "This model is not configured for this provider.",
  ],
  credentialsLocked: [
    "凭证已加密，但当前无法访问系统钥匙串。请解锁钥匙串后重试。",
    "Credentials are encrypted, but the system keychain is unavailable. Unlock it and try again.",
  ],
  aborted: [
    "请求已中断，请重试。",
    "The request was interrupted. Please try again.",
  ],
  agentFailed: ["Agent 运行失败", "The Agent run failed."],
  agentBusy: [
    "当前任务仍在运行，请稍后重试或排队发送。",
    "A task is already running. Wait for it to finish or queue your message.",
  ],
  compactionBusy: [
    "请等待当前任务和排队消息处理完毕，再压缩上下文。",
    "Wait for the current task and queued messages before compacting context.",
  ],
  compactionEmpty: [
    "当前没有可压缩的上下文。",
    "There is no context to compact yet.",
  ],
  compactionFailed: [
    "无法压缩上下文，请稍后重试。",
    "Could not compact context. Please try again.",
  ],
} as const;

export type ErrorCode = keyof typeof errorCodes;

export function errorMessageFor(
  locale: string | undefined,
  code: ErrorCode,
): string {
  return errorCodes[code][locale?.startsWith("en") ? 1 : 0];
}
