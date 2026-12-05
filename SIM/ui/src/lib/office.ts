/**
 * Кабинет читает только свой срез. Цех не запрашивается.
 */
import type { OfficeResponse } from '../../../api-client/types.ts';
import type { Client } from '../../../api-client/client.ts';

export async function loadOffice(
  api: Pick<Client, 'office'>,
  sessionId: string,
  shift?: number,
): Promise<OfficeResponse> {
  return shift === undefined ? api.office(sessionId) : api.office(sessionId, shift);
}
