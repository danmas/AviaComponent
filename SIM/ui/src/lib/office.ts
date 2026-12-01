/**
 * Кабинет читает только свой срез. Цех не запрашивается.
 */
import type { OfficeResponse } from '../../../api-client/types.ts';
import type { Client } from '../../../api-client/client.ts';

export async function loadOffice(api: Pick<Client, 'office'>, sessionId: string): Promise<OfficeResponse> {
  return api.office(sessionId);
}
