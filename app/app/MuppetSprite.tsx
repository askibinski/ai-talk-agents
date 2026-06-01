"use client";

type SpriteDef = {
  palette: Record<string, string>;
  rows: string[];
};

const KERMIT: SpriteDef = {
  palette: {
    G: "#7cb342",
    D: "#558b2f",
    K: "#1c1c1c",
    W: "#ffffff",
    B: "#1a1a1a",
  },
  rows: [
    "..WW......WW..",
    ".WKWW....WWKW.",
    ".WBKW....WKBW.",
    ".WWWWWWWWWWWW.",
    "GGGGGGGGGGGGGG",
    "GGGGGGGGGGGGGG",
    "GGKGGGGGGGGKGG",
    "GGGKKKKKKKKGGG",
    "GGGGGGGGGGGGGG",
    ".GGGGGGGGGGGG.",
    "..GGGGGGGGGG..",
    ".DDDDDDDDDDDD.",
    "D.D.D.D.D.D.D.",
    ".GGGGGGGGGGGG.",
    ".GG........GG.",
    ".GG........GG.",
  ],
};

const BUNSEN: SpriteDef = {
  palette: {
    H: "#b5c873",
    D: "#8aa050",
    K: "#1c1c1c",
    W: "#f5f1e4",
    T: "#d4a93f",
  },
  rows: [
    "....HHHHHH....",
    "...HHHHHHHH...",
    "..HHHHHHHHHH..",
    ".HHHHHHHHHHHH.",
    ".HHKKHHHHKKHH.",
    ".HHKKHHHHKKHH.",
    ".HHHHHHHHHHHH.",
    "..HHHHHHHHHH..",
    "...HHHHHHHH...",
    "....HHHHHH....",
    "...WWWWWWWW...",
    "..WWWTTTTWWW..",
    ".WWWWTTTTWWWW.",
    ".WWWWWWWWWWWW.",
    ".WW........WW.",
    ".WW........WW.",
  ],
};

const CHEF: SpriteDef = {
  palette: {
    W: "#ffffff",
    F: "#f5cfa0",
    B: "#5d3a1a",
    A: "#ebebeb",
    R: "#c93d3d",
    K: "#1c1c1c",
  },
  rows: [
    "...WWWWWWWW...",
    "..WWWWWWWWWW..",
    "..WWWWWWWWWW..",
    "..WWWWWWWWWW..",
    "..WWWWWWWWWW..",
    ".WWWWWWWWWWWW.",
    ".FFFBBBBBBFFF.",
    ".FFFFFFFFFFFF.",
    ".FFBBBBBBBBFF.",
    ".FBBBBBBBBBBF.",
    ".BBBBBBBBBBBB.",
    "..BBBBBBBBBB..",
    "..AAAAAAAAAA..",
    ".AAAARRRRAAAA.",
    ".AAA......AAA.",
    ".AAA......AAA.",
  ],
};

const STATLER: SpriteDef = {
  palette: {
    P: "#f5b899",
    H: "#bdbdbd",
    K: "#1c1c1c",
    S: "#2a2a2a",
    W: "#ffffff",
    T: "#a93a3a",
  },
  rows: [
    "....PPPPPP....",
    "...PPPPPPPP...",
    "..PPPPPPPPPP..",
    ".HHPPPPPPPPHH.",
    ".HHPPPPPPPPHH.",
    ".HHPKPPPPKPHH.",
    ".HHPPPPPPPPHH.",
    "..PPPKKKKPPP..",
    "...PPPPPPPP...",
    "....PPPPPP....",
    "...WWTTTTWW...",
    "..SSWTTTTWSS..",
    ".SSSWTTTTWSSS.",
    "SSSSSSSSSSSSSS",
    "SS..........SS",
    "SS..........SS",
  ],
};

const WALDORF: SpriteDef = {
  palette: {
    P: "#f7c0a2",
    K: "#1c1c1c",
    S: "#2a2a2a",
    W: "#ffffff",
    T: "#1e4a8a",
    E: "#f4f1ea",
  },
  rows: [
    "....PPPPPP....",
    "...PPPPPPPP...",
    "..PPPPPPPPPP..",
    ".PPPPPPPPPPPP.",
    ".PPPPPPPPPPPP.",
    ".PEEPPPPPPEEP.",
    ".PPKPPPPPPKPP.",
    ".PPPPPPPPPPPP.",
    "..PPPKKKKPPP..",
    "...PPPPPPPP...",
    "...WWTTTTWW...",
    "..SSWTTTTWSS..",
    ".SSSWTTTTWSSS.",
    "SSSSSSSSSSSSSS",
    "SS..........SS",
    "SS..........SS",
  ],
};

export const SPRITES = {
  kermit: KERMIT,
  bunsen: BUNSEN,
  chef: CHEF,
  statler: STATLER,
  waldorf: WALDORF,
} as const;

export type MuppetName = keyof typeof SPRITES;

export function MuppetSprite({
  name,
  size = 56,
  title,
}: {
  name: MuppetName;
  size?: number;
  title?: string;
}) {
  const sprite = SPRITES[name];
  const w = sprite.rows[0].length;
  const h = sprite.rows.length;
  const cells: React.ReactNode[] = [];
  for (let y = 0; y < h; y++) {
    const row = sprite.rows[y];
    for (let x = 0; x < w; x++) {
      const c = row[x];
      const color = sprite.palette[c];
      if (!color) continue;
      cells.push(
        <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={color} />
      );
    }
  }
  return (
    <svg
      width={size}
      height={Math.round((size * h) / w)}
      viewBox={`0 0 ${w} ${h}`}
      className="muppet-sprite"
      shapeRendering="crispEdges"
      role={title ? "img" : "presentation"}
      aria-label={title}
    >
      {cells}
    </svg>
  );
}
