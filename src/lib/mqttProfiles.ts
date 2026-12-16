// Regras de perfis MQTT independentes de React, para que possam ser testadas no Node.

interface NamedProfile { id: string; name: string }

export const normalizeProfileName = (name: string): string => name.trim().replace(/\s+/g, ' ');

/** Nome já usado por outro perfil, sem diferenciar maiúsculas e espaços extras. */
export function profileNameTaken(profiles: readonly NamedProfile[], name: string, exceptId?: string | null): boolean {
  const key = normalizeProfileName(name).toLocaleLowerCase();
  return profiles.some(profile => profile.id !== exceptId && normalizeProfileName(profile.name).toLocaleLowerCase() === key);
}

/**
 * Tópicos persistidos que podem ser assinados: apenas strings não vazias, sem
 * repetição, que cabem nos limites de tópico e até o limite de assinaturas.
 */
export function restorableTopics(saved: unknown, limit: number, fits: (topic: string) => boolean): string[] {
  if (!Array.isArray(saved)) return [];
  const topics: string[] = [];
  for (const topic of saved) {
    if (topics.length >= limit) break;
    if (typeof topic !== 'string' || topic.length === 0 || topics.includes(topic) || !fits(topic)) continue;
    topics.push(topic);
  }
  return topics;
}

/** Tópicos pendentes que a sessão atual ainda não assinou, na ordem salva. */
export const topicsToRestore = (pending: readonly string[], active: readonly string[]): string[] =>
  pending.filter(topic => !active.includes(topic));

/** Conectado, o perfil guarda as assinaturas ativas; desconectado, preserva as pendentes. */
export const topicsForProfile = (connected: boolean, active: readonly string[], pending: readonly string[]): string[] =>
  [...(connected ? active : pending)];
