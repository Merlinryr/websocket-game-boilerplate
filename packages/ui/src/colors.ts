export const PLAYER_COLORS = [0xff6246, 0x41c8ff, 0xffc441, 0x97e967, 0xe48cff, 0xff8ca6] as const;
export const PLAYER_COLORS_HEX = PLAYER_COLORS.map((color) => `#${color.toString(16).padStart(6, "0")}`);
export const playerColor = (id: number): string => PLAYER_COLORS_HEX[id % PLAYER_COLORS.length]!;
