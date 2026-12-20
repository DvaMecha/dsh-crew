// Demo model catalog shared by the E1 Host domain. The real version will read
// ctx.modelController.catalog() from the live DSH Host; for the persistence
// milestone this mirrors the UI prototype catalog so availability/graying rules
// stay deterministic and testable.
export const MODEL_CATALOG = [
  {
    id: 'deepseek-account',
    name: 'DeepSeek',
    models: [
      { id: 'deepseek-flash', name: 'DeepSeek Flash' },
      { id: 'deepseek-v4', name: 'DeepSeek V4 Pro' },
    ],
  },
  {
    id: 'yitian',
    name: 'Yitian',
    models: [
      { id: 'gpt-6.1-sol', name: 'GPT-6.1 Sol' },
      { id: 'glm-5.2', name: 'GLM-5.2' },
      { id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash' },
      { id: 'qwen3.8-max', name: 'Qwen3.8 Max' },
    ],
  },
]

export function modelAvailable(emp) {
  const b = emp && emp.model
  if (!b || !b.provider || !b.model) return false
  const group = MODEL_CATALOG.find(g => g.id === b.provider)
  return Boolean(group && group.models.some(m => m.id === b.model))
}
