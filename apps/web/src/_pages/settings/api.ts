import {
  NotificationChannelSchema,
  TelegramAvailabilitySchema,
  TelegramLinkSchema,
  TelegramLinkStatusSchema,
} from '@veylance/contracts';
import { z } from 'zod';
import { apiClient } from '@/shared/api/client';

export type Channel = z.infer<typeof NotificationChannelSchema>;
export type TelegramLink = z.infer<typeof TelegramLinkSchema>;

const projectChannelsPath = (projectId: string) =>
  `/api/projects/${encodeURIComponent(projectId)}/channels`;
const channelPath = (id: string) => `/api/channels/${encodeURIComponent(id)}`;

export async function fetchChannels(projectId: string) {
  const response = await apiClient.request(projectChannelsPath(projectId));
  return z.array(NotificationChannelSchema).parse(await response.json());
}

export async function fetchTelegramAvailability() {
  const response = await apiClient.request(
    '/api/channels/telegram/availability',
  );
  return TelegramAvailabilitySchema.parse(await response.json());
}

export async function createEmailChannel(projectId: string, email: string) {
  const response = await apiClient.request(projectChannelsPath(projectId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  return NotificationChannelSchema.parse(await response.json());
}

export async function createTelegramLink(projectId: string) {
  const response = await apiClient.request(
    `${projectChannelsPath(projectId)}/telegram/link`,
    { method: 'POST' },
  );
  return TelegramLinkSchema.parse(await response.json());
}

export async function fetchTelegramLinkStatus(projectId: string, id: string) {
  const response = await apiClient.request(
    `${projectChannelsPath(projectId)}/telegram/link/${encodeURIComponent(id)}`,
  );
  return TelegramLinkStatusSchema.parse(await response.json());
}

export async function setChannelEnabled(id: string, enabled: boolean) {
  const response = await apiClient.request(channelPath(id), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
  return NotificationChannelSchema.parse(await response.json());
}

export async function deleteChannel(id: string) {
  await apiClient.request(channelPath(id), { method: 'DELETE' });
}

export async function testChannel(id: string) {
  await apiClient.request(`${channelPath(id)}/test`, { method: 'POST' });
}
