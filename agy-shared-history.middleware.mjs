// Provider-scoped Magpie gateway middleware. No imports, cache or I/O.
// Mirror the provider's *historical* image budget before protocol conversion.
// The provider remains responsible for decoding media and enforcing its limits.
const maxImages = 3
const maxBytes = 4 * 1024 * 1024
const omitted = "[an earlier image, not attached again]"
const summaryPrefix = "Another language model started to solve this problem and produced a summary of its thinking process."

function summary(text) {
  return typeof text === "string" && text.slice(0, 256).trimStart().startsWith(summaryPrefix)
}

// Keep the whole current user turn, even across multiple tool round trips.
// A tool call is not a completed answer. Moving the budget along with each
// tool result would change the prefix of an ACP session waiting for a tool.
function boundary(items) {
  let user = false
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]
    if (item?.role === "user") {
      user = true
      if (summary(item.content)) return [i, 0]
      if (!Array.isArray(item.content)) continue
      for (let j = item.content.length - 1; j >= 0; j--) {
        const part = item.content[j]
        if ((part?.type === "input_text" || part?.type === "text") && summary(part.text)) return [i, j]
      }
    } else if (user && item?.role === "assistant" && !item.tool_calls?.length &&
               !item.function_call && item.phase !== "commentary" && item.status !== "in_progress") {
      return [i, 0]
    }
  }
}

// Only ordinary inline images. Estimate decoded size from the base64 length
// and padding without decoding, copying or matching the entire payload.
function imageBytes(part, chat) {
  if (part?.type !== (chat ? "image_url" : "input_image")) return 0
  const url = chat ? part.image_url?.url : part.image_url
  if (typeof url !== "string") return 0
  const header = /^data:image\/[a-z0-9.+-]+;base64,/i.exec(url.slice(0, 96))
  if (!header) return 0
  const length = url.length - header[0].length
  const padding = url.endsWith("==") ? 2 : url.endsWith("=") ? 1 : 0
  return Math.max(0, Math.floor(length * 3 / 4) - padding)
}

export function onRequest(body, ctx) {
  if (typeof body?.model !== "string" || !body.model.startsWith("agy-shared/")) return
  const chat = ctx.path?.endsWith("/chat/completions")
  if (!chat && !ctx.path?.endsWith("/responses")) return
  const field = chat ? "messages" : "input"
  const items = body[field]
  if (!Array.isArray(items)) return
  const cut = boundary(items)
  if (!cut) return

  let changed, count = 0, bytes = 0, full = false
  for (let i = cut[0]; i >= 0; i--) {
    const item = items[i]
    const output = !chat && (item?.type === "function_call_output" || item?.type === "custom_tool_call_output")
    if (!output && item?.role !== "user" && !(chat && item?.role === "tool")) continue
    const key = output ? "output" : "content"
    const parts = item[key]
    if (!Array.isArray(parts)) continue
    let next
    for (let j = (i === cut[0] ? cut[1] : parts.length) - 1; j >= 0; j--) {
      const size = imageBytes(parts[j], chat)
      if (!size) continue
      if (!full && count < maxImages && bytes + size <= maxBytes) {
        count++
        bytes += size
        continue
      }
      full = true
      if (!next) next = parts.slice()
      next[j] = { type: chat ? "text" : "input_text", text: omitted }
    }
    if (next) {
      if (!changed) changed = items.slice()
      changed[i] = { ...item, [key]: next }
    }
  }
  if (changed) return { ...body, [field]: changed }
}
