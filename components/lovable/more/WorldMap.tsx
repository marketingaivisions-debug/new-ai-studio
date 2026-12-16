'use client';

import { useMemo, useState } from 'react';
import { num, type NameCount } from '@/lib/cloud/more-client';
import { COLORS, share } from './charts';

// Land as rows of dots: in each row (split by "|") the columns that are land, on a Miller projection
// from 83.6° north. Drawn by hand from rough outlines: it shows where, not borders.
const COLS = 140;
const NORTH = 83.6;
const LAND =
  '57-58|35-44,47-59|34-43,45-61|33-41,43-61,76-79,106-108|34-40,42-62,75-78,108|34-39,42-61,75-76,109|32-34,38,43-61,107-111|25-27,32-37,47-61,93,103-111,123-126|23,48-61,92,101-114,125|21-23,26-29,35-40,48-60,91,99-118,123-124|9,24-29,33,37-42,49-61,90-91,96-97,99-128|6-14,19-20,24-29,32-33,39-42,49-58,77-81,96-131,133-136|0,5-27,33-37,41-44,49-57,76-84,87-139|0-2,4-35,41-44,49-55,74-81,83-84,87-139|0,5-35,41-44,50-53,61-64,74-77,80-83,86-139|6-33,40-43,50-53,73-76,78-138|6-33,40-41,51-53,72-76,78-137|6-11,14-32,39-41,52,71-76,78,81-128,132-135|9,17-32,40-44,68,74-77,79-124,132|7,18-34,40-45,67-68,73-75,78-122,130-132|19-37,39-47,66-67,69,73,77-122,131-132|19-37,39-47,66,68-69,71-123,130-131|21-46,48,68-69,71-125|22-42,47-48,69-123|22-33,37-44,69-123,125|21-34,38-44,69-73,75-80,82,84-87,90-121|22-42,66-70,73-75,77-80,86-88,90-120,125|21-40,66-70,73,75,77-78,80-88,90-119,124|22-40,60,66-69,75,78,80-88,91-115,119,124|22-39,67,70-73,79,82-116,119,122-123|24-39,67-73,84-116,121-122|24-37,66-75,77-78,83-116,120|25-32,38,63,66-82,84-88,90-116|25,27-31,64-88,92-115|28-31,64-91,96-115,117|8,28-31,37-38,63-83,85-92,96-112|9,29-32,35,64-84,86-92,98-102,106-110,112|30-34,39,43,63-83,86-90,98-101,106-110,116|34-37,46,60,63-85,87-88,99-100,108-111,117|36,41,63-85,99-100,105,109-111,117-118|37,40-46,65-89,100,108,116|39-46,65-88,108,117-118|40-49,72-88,98,107,109,114-115|39-49,73-86,108,112-114,119|34,39-50,74-85,109,113-115,121|38-53,74-84,91,109-110,113-114,116,119,121-124|39-55,75-84,124-126,128|39-55,75-84,113,115-116,118,123-127,131|40-55,75-85,125|2,40-53,75-84,88,120-121,125|41-54,75-84,87-89,118-122,125-126,134|11,42-53,74-83,87-88,117-125,138|1,43-53,75-83,87-88,91-92,115-127,134|42-51,75-82,86-87,114-127|43-50,76-82,114-129|42-50,76-81,114-128|42-49,77-81,115-128|42-48,77-79,114-117,121-128|42-47,124-128,137|41-46,124-127,137-138|41-44,138|41-43,126,136|41-44,136|40-42,134-135|41-43|40-42|41-42,46|41-43|';

// A point inside each country: longitude, latitude
const COUNTRIES =
  'AF66,34 AX20,60.2 AL20,41 DZ3,28 AS-170.7,-14.3 AD1.6,42.5 AO17.5,-12.5 AI-63,18.2 AG-61.8,17.1 AR-64,-34 AM45,40.2 AW-70,12.5 AU134,-25 AT14.1,47.6 AZ47.7,40.4 BS-77,24.5 BH50.5,26 BD90.3,23.8 BB-59.5,13.2 BY28,53.6 BE4.6,50.6 BZ-88.6,17.2 BJ2.3,9.5 BM-64.7,32.3 BT90.4,27.4 BO-64.7,-16.7 BQ-68.3,12.2 BA17.8,44.2 BW23.8,-22.2 BR-52,-10 BN114.7,4.5 BG25.3,42.7 BF-1.7,12.3 BI29.9,-3.4 BL-62.8,17.9 KH105,12.7 CM12.6,5.6 CA-106,57 CV-23.9,15.1 KY-80.9,19.4 CF20.5,6.6 TD18.6,15.4 CL-71,-33 CN103.5,35 CO-73.1,3.9 KM43.7,-11.9 CG15.2,-0.8 CD23.6,-2.9 CK-159.8,-21.2 CR-84.2,10 CI-5.6,7.6 HR16.4,45.5 CU-79,21.6 CW-69,12.2 CY33.2,35 CZ15.3,49.8 DK9.5,56 DJ42.6,11.7 DM-61.4,15.4 DO-70.5,18.9 EC-78.4,-1.4 EG29.8,26.5 EH-12.2,24.2 SV-88.9,13.7 GQ10.3,1.7 ER38.8,15.4 EE25.5,58.7 SZ31.5,-26.6 ET39.6,8.6 FK-59.4,-51.8 FM158.2,6.9 FO-6.9,62 FJ178,-17.8 FI26.3,64.5 FR2.4,46.6 GF-53.2,4 PF-149.5,-17.7 GA11.8,-0.6 GM-15.4,13.4 GE43.5,42.2 DE10.4,51.1 GG-2.6,49.5 GH-1.2,7.9 GI-5.4,36.1 GR22.6,39.3 GL-41.5,74.7 GD-61.7,12.1 GP-61.4,16.2 GU144.8,13.4 GT-90.4,15.7 GN-10.9,10.4 GW-14.9,12 GY-58.9,4.8 HT-72.7,18.9 HN-86.6,14.8 HK114.2,22.3 HU19.4,47.2 IS-18.6,65 IN79,22.5 ID114,-2 IR54.3,32.6 IQ43.7,33 IE-8,53.2 IM-4.5,54.2 IL35,31.4 IT12.1,42.8 JM-77.3,18.1 JP138,36.5 JE-2.1,49.2 JO36.8,31.2 KZ67.3,48.2 KE37.8,0.6 KI173,1.4 KN-62.7,17.3 KP127.2,40.2 KR127.8,36.4 KW47.6,29.3 KG74.5,41.5 LA103.7,18.5 LV24.9,56.9 LB35.9,33.9 LC-61,13.9 LS28.2,-29.6 LR-9.3,6.4 LY18,27 LI9.5,47.2 LK80.7,7.6 LT23.9,55.3 LU6.1,49.8 MO113.5,22.2 MG46.7,-19.4 MW34.3,-13.2 MY102,4 MV73.5,3.2 ML-3.5,17.3 MT14.4,35.9 MH171.2,7.1 MQ-61,14.6 MR-10.3,20.3 MU57.6,-20.3 MX-102.5,23.9 MD28.5,47.2 MC7.4,43.7 MF-63,18.1 MN103,46.8 ME19.2,42.8 MS-62.2,16.7 MA-6.3,31.9 MZ35.5,-17.3 MM96.5,21.2 MP145.6,15.1 NA17.2,-22.1 NR166.9,-0.5 NP83.9,28.3 NL5.3,52.1 NC165.7,-21.3 NZ172,-41.8 NI-85,12.8 NE9.4,17.4 NG8.1,9.6 MK21.7,41.6 NO9,61 OM56.1,20.6 PK69.3,30 PM-56.3,46.9 PW134.6,7.5 PS35.2,32 PA-80.1,8.5 PG145.2,-6.5 PY-58.4,-23.2 PE-74.4,-9.2 PH122.9,11.8 PL19.4,52.1 PT-8.5,39.6 PR-66.5,18.2 QA51.2,25.3 RE55.5,-21.1 RO25,45.9 RS20.8,44.2 RU96,61.5 RW29.9,-2 WS-172.2,-13.7 SM12.5,43.9 ST6.7,0.4 SA44.5,24.1 SN-14.5,14.4 SC55.5,-4.7 SL-11.8,8.6 SG103.8,1.4 SX-63.1,18 SK19.5,48.7 SI14.8,46.1 SB160,-9.2 SO45.9,5 ZA25,-29 SS30.2,7.3 ES-3.6,40.3 SD30,16 SR-55.9,4.1 SE16.7,62.8 CH8.2,46.8 SY38.5,35 TW121,23.8 TC-71.8,21.8 TJ71,38.5 TZ34.8,-6.3 TH101,15.1 TL125.8,-8.8 TG1,8.5 TO-175.2,-21.2 TT-61.3,10.4 TN9.6,34.1 TR35.2,39 TM59.4,39.1 TV179.2,-8.5 UG32.4,1.3 UA31.4,49 AE54.3,23.9 GB-2,54 US-98.5,39.5 UY-56,-32.8 UZ63.2,41.8 VC-61.2,13.2 VU167,-15.5 VA12.5,41.9 VE-66.2,7.1 VG-64.6,18.4 VI-64.8,18.1 VN106.3,16.6 WF-177,-13.3 XK20.9,42.6 YE47.6,15.9 YT45.2,-12.8 ZM27.8,-13.5 ZW29.9,-19';

const CELL = 10;
const miller = (lat: number) => 1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * ((lat * Math.PI) / 180)));
const ROWS = LAND.split('|');
const W = COLS * CELL;
const H = ROWS.length * CELL;

/** One path for all the dots: each is a zero-length line with round ends */
const DOTS = ROWS.map((row, r) =>
  row
    .split(',')
    .filter(Boolean)
    .map((part) => {
      const [from, to = from] = part.split('-').map(Number);
      let d = '';
      for (let c = from; c <= to; c++) d += `M${(c + (r % 2 ? 1 : 0.5)) * CELL},${(r + 0.5) * CELL}h0`;
      return d;
    })
    .join('')
).join('');

const PLACES = new Map(
  COUNTRIES.split(' ').map((c) => {
    const [lon, lat] = c.slice(2).split(',').map(Number);
    return [c.slice(0, 2), { x: ((lon + 180) / 360) * W, y: ((miller(NORTH) - miller(lat)) / ((2 * Math.PI) / COLS)) * CELL }] as const;
  })
);

let names: Intl.DisplayNames | null = null;
/** "IN" → "India" */
export function countryName(code: string) {
  if (!code) return 'Unknown';
  try {
    names ??= new Intl.DisplayNames(['en'], { type: 'region' });
    return names.of(code) ?? code;
  } catch {
    return code;
  }
}

/** Where visits came from: a circle in each country, larger for more visits */
export default function WorldMap({ countries }: { countries: NameCount[] }) {
  const [on, setOn] = useState<string | null>(null);
  const total = countries.reduce((t, c) => t + c.count, 0);
  const marks = useMemo(() => {
    const most = Math.max(1, ...countries.map((c) => c.count));
    return countries
      .flatMap((c) => {
        const at = PLACES.get(c.name);
        return at ? [{ ...c, ...at, r: 13 + 33 * Math.sqrt(c.count / most) }] : [];
      })
      .sort((a, b) => b.r - a.r);
  }, [countries]);
  const tip = marks.find((m) => m.name === on);
  return (
    <div className="relative" onPointerLeave={() => setOn(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full h-auto" role="group" aria-label="World map of visits">
        <path d={DOTS} stroke="#5b6172" strokeWidth={6.4} strokeLinecap="round" fill="none" aria-hidden />
        {marks.map((m) => (
          <g key={m.name} tabIndex={0} role="img" aria-label={`${countryName(m.name)}: ${num(m.count)} page views, ${share(m.count, total)}`} className="outline-none" onPointerEnter={() => setOn(m.name)} onFocus={() => setOn(m.name)} onBlur={() => setOn(null)}>
            <circle cx={m.x} cy={m.y} r={Math.max(m.r, 32)} fill="transparent" />
            <circle cx={m.x} cy={m.y} r={m.r} fill={COLORS[0]} fillOpacity={on === m.name ? 0.6 : 0.38} stroke={COLORS[0]} strokeWidth={on === m.name ? 7 : 4} />
          </g>
        ))}
      </svg>
      {tip && (
        <div
          className="absolute z-10 pointer-events-none rounded-8 border border-[var(--lm-line-2)] bg-[var(--lm-raised)] px-10 py-6 text-[12px] whitespace-nowrap shadow-lg"
          style={{ left: `${(tip.x / W) * 100}%`, top: `${(tip.y / H) * 100}%`, transform: tip.x > W / 2 ? 'translate(calc(-100% - 14px), -50%)' : 'translate(14px, -50%)' }}
        >
          <strong className="font-semibold tabular-nums">{num(tip.count)}</strong> <span className="text-[var(--lm-ink-2)]">{countryName(tip.name)}</span>
        </div>
      )}
    </div>
  );
}
