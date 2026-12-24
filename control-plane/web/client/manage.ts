/** Composes the authenticated single-server management page. */
import { initToast, runAction } from './common';
import { initServerControls } from './manageControls';
import { initGameSetup } from './manageGameSetup';
import { initPlayerManagement } from './managePlayers';
import { initRconControls } from './manageRcon';
import { buttonOf, on } from './manageShared';
import { initBackups, initLiveStatus, initWorkshopMap } from './manageWorkshopStatus';

export function initManagePage(serverId: string): void {
  initToast();
  initGameSetup(serverId);
  initServerControls(serverId);
  initPlayerManagement(serverId);
  initRconControls(serverId);
  initBackups(serverId);
  initWorkshopMap(serverId);
  const refreshStatus = initLiveStatus(serverId);
  on('#manage-reconnect', 'click', (event) => {
    runAction(buttonOf(event), '/api/reconnect-server', { server_id: serverId }, refreshStatus);
  });
}
