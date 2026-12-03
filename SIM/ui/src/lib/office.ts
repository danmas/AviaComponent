/**
 * Кабинет читает только свой срез. Цех не запрашивается.
 */
import type { OfficeResponse } from '../../../api-client/types.ts';
import type { Client } from '../../../api-client/client.ts';

export async function loadOffice(
  api: Pick<Client, 'office'>,
  sessionId: string,
  minute?: number,
): Promise<OfficeResponse> {
  return minute === undefined ? api.office(sessionId) : api.office(sessionId, minute);
}
