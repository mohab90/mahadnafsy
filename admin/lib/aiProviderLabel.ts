/** The AI service a screen names, in Arabic: the model's code name stays in the tooltip for whoever configures it (6 Dec 2026, U9). */
const PROVIDER_AR: Record<string, string> = { gemini: 'جيميناي من جوجل', openai: 'شات جي بي تي', claude: 'كلود' };

export function aiProviderLabel(provider?: string): string {
  return PROVIDER_AR[String(provider || 'gemini').toLowerCase()] || 'مساعد ذكاء اصطناعي';
}
