export const SUPPORTED_GAMES = [
  {
    id: 'cs2',
    name: 'Counter-Strike 2 / CS:GO',
    yaw: 0.022
  },
  {
    id: 'valorant',
    name: 'VALORANT',
    yaw: 0.07
  },
  {
    id: 'apex',
    name: 'Apex Legends',
    yaw: 0.022
  },
  {
    id: 'overwatch',
    name: 'Overwatch 2',
    yaw: 0.0066
  },
  {
    id: 'fortnite',
    name: 'Fortnite',
    yaw: 0.005555
  },
  {
    id: 'cod',
    name: 'Call of Duty / Warzone',
    yaw: 0.0066
  }
];

export class AimTools {
  getGame(gameId) {
    return SUPPORTED_GAMES.find(g => g.id.toLowerCase() === gameId.toLowerCase()) || null;
  }

  calculateCm360(gameId, sens, dpi = 800) {
    const game = this.getGame(gameId);
    if (!game) throw new Error(`Game ${gameId} not supported`);
    if (sens <= 0 || dpi <= 0) return 0;

    // (360 degrees * 2.54 cm/inch) / (dpi * inGameSens * yaw)
    return (360 * 2.54) / (dpi * sens * game.yaw);
  }

  convertSensitivity(fromGameId, toGameId, sens) {
    const fromGame = this.getGame(fromGameId);
    const toGame = this.getGame(toGameId);
    if (!fromGame) throw new Error(`Game ${fromGameId} not supported`);
    if (!toGame) throw new Error(`Game ${toGameId} not supported`);

    // Invariant: cm/360 stays identical -> sensFrom * yawFrom = sensTo * yawTo
    return (sens * fromGame.yaw) / toGame.yaw;
  }
}
