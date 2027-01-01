'use client'
// A new affirmative action is required before every external recognition request.
export function recognitionFetch(path: string, init: RequestInit) {
  if (
    !window.confirm(
      '本次识别会把所选截图、语音、文档或文字交由站点配置的云端识别服务处理。请先遮挡聊天、账号及无关个人信息。仅同意本次处理？取消后不发送，可手动操作或联系管理员。详见页脚《第三方信息处理》。',
    )
  ) {
    return Promise.resolve(Response.json({ error: '已取消，本次内容未发送。' }, { status: 403 }))
  }
  const headers = new Headers(init.headers)
  headers.set('X-Recognition-Consent', 'once')
  return fetch(path, { ...init, headers })
}
