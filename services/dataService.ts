import { DUMMY_DRIVERS, DUMMY_EXPENSES, DUMMY_USERS, DUMMY_TRUCKS, DUMMY_MAINTENANCE, DUMMY_TRACKING } from '../constants';
import { parseData, type UserData } from '../lib/data';
import { isDemo } from './session';
import { readLocalData, writeLocalData } from '../lib/localData';
import { onlineRequest, setWorkspaceOwner } from './online';
import type { User } from '../types';
import {releaseSavedEdits} from './editing';
import { diffRecords } from '../lib/records';
export async function fetchUserData(user?: User): Promise<UserData> {
 if (isDemo) return readLocalData(localStorage, { expenses: DUMMY_EXPENSES, drivers: DUMMY_DRIVERS, users: DUMMY_USERS, trucks: DUMMY_TRUCKS, maintenance: DUMMY_MAINTENANCE, trackingData: DUMMY_TRACKING, revision: 0 }, user);
 const data = await onlineRequest<UserData & {workspaceOwner?: string}>('data');
 if(data.workspaceOwner) setWorkspaceOwner(data.workspaceOwner);
 return parseData(data);
}
// base = como a base estava no último carregamento/salvamento; online só vai o que mudou desde ela.
export async function saveUserData(input: UserData, user: User, base?: UserData): Promise<number> {
 const data = parseData(input);
 if (isDemo) return writeLocalData(localStorage, data, user);
 if (!base) throw new Error('Base anterior indisponível. Recarregue a página antes de salvar.');
 const changes = diffRecords(base as any, data as any);
 const result = await onlineRequest<{revision:number}>('data', {method:'PUT',body:JSON.stringify({changes})});
 await releaseSavedEdits();
 return result.revision;
}
