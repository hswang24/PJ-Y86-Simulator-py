// Six miniature components, projected onto the same isometric grid.
const palette = {
  blue:   ['#e1f4ff', '#8accff', '#448bff', '#2862e8', '#2147bc'],
  violet: ['#eee8ff', '#ba9bff', '#9873f7', '#7955ea', '#5937bd'],
  mint:   ['#d6fff8', '#7de2d4', '#28c7b4', '#0da698', '#087f77'],
  ice:    ['#d8f5ff', '#85d6ff', '#40affb', '#2384dc', '#1c58be'],
  gold:   ['#fff5dd', '#ffd491', '#ffac4e', '#f08727', '#c65409'],
  indigo: ['#ebefff', '#b7c5ff', '#7c97ff', '#516bec', '#3847c1'],
  metal:  ['#ffffff', '#f3f7ff', '#d2def2', '#a8bde0', '#7592bf'],
};
const diamond = 'M-46 -3.6 -7 -25Q0 -28.65 7 -25L46 -3.6Q52 0 46 3.6L7 25Q0 28.65 -7 25L-46 3.6Q-52 0-46-3.6Z';
const group = (content, t) => `<g transform="${t}">${content}</g>`;
const path = (d, fill, attrs = '') => `<path d="${d}" fill="${fill}" ${attrs}/>`;
const line = (d, color = 'white', w = 2, opacity = 1) =>
  path(d, 'none', `stroke="${color}" stroke-linejoin="round" stroke-linecap="round" stroke-width="${w}" opacity="${opacity}"`);
const repeat = (n, draw) => Array.from({length: n}, (_, i) => draw(i)).join('');
const grad = (id, stops, horizontal = false) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="${horizontal ? '1' : '.75'}" y2="${horizontal ? '0' : '1'}">${stops.map(([at, color]) => `<stop offset="${at}" stop-color="${color}"/>`).join('')}</linearGradient>`;
export function makeHardware() {
  const defs = Object.entries(palette).map(([key, [a,b,c,d,e]]) =>
    grad(key+'Top', [[0,a],[.46,b],[1,c]]) +
    grad(key+'Light', [[0,'white'],[.58,a],[1,b]]) +
    grad(key+'Side', [[0,c],[.05,b],[.36,c],[.485,c],[.54,d],[.94,e],[1,d]], true)
  ).join('');
  return `<svg width="0" height="0" aria-hidden="true" style="position:absolute"><defs>${defs}
    <radialGradient id="baseShadow"><stop stop-color="#345380" stop-opacity=".29"/><stop offset="1" stop-color="#405780" stop-opacity="0"/></radialGradient>
    <linearGradient id="polish" x2=".65" y2="1"><stop stop-color="white" stop-opacity=".8"/><stop offset="1" stop-color="white" stop-opacity="0"/></linearGradient>
    </defs></svg>`;
}
function plate(y, color, h = 9, scale = 1, light = false) {
  const side = `M-49 0V${h}q0 1.8 3 3.6l39 21.4q7 3.65 14 0l39-21.4q3-1.8 3-3.6V0Z`;
  return group(path(side, `url(#${color}Side)`) +
    path(diamond, `url(#${color}${light?'Light':'Top'})`, 'stroke="#fff" stroke-opacity=".8" stroke-width="1.15"') +
    group(line(diamond, 'url(#polish)', 1.3), 'scale(.938 .915)'),
    `translate(0 ${y}) scale(${scale})`);
}
function pins(y) {
  const pins = repeat(7,i=> group(
    path('M-6 0 -1 -3 6 1 1 4Z','#d4def1')+path('M1 4 6 1V5L1 8Z','#839bc1')+path('M-6 0 1 4V8L-6 4Z','#b2c5df'),
    `translate(${13+i*5.5} ${y-3*i}) scale(.84)`));
  return pins + group(pins, 'scale(-1 1)');
}
function lights(y) {
  return repeat(3, i => `<ellipse cx="${18+6*i}" cy="${y-i*3.3}" rx="1.6" ry="1.9" fill="white" opacity="${1-.17*i}"/>`);
}
const components = [
  // Fetch: stacked instruction pages
  () => plate(69,'blue',7,.97) + plate(56,'blue',7,.97,true) + plate(41,'blue',8) +
    group(line('M-18 10h32 M-18 0H7 M-18-10H0','white',4.9,.98),
      'matrix(.73 -.4 .73 .4 0 41)'),
  // Decode: split an instruction word into fields
  () => pins(85) + plate(54,'violet',10) + plate(50,'metal',6,.92,true) +
    [[0,26],[-19,37],[19,37],[0,48]].map(([x,y]) =>
      group(plate(y,'violet',32,.358),`translate(${x} 0)`)).join(''),
  // Execute: arithmetic unit
  () => pins(86) + plate(55,'mint',10) + plate(49,'metal',7,.94,true) +
    group(line(diamond,'#169b95',1.3,.5),'translate(0 49) scale(.83)') +
    plate(37,'mint',15,.77) +
    group(line('M-24 7 -18-7 -12 7M-22 3h8 M-6-7V7H4 M10-7V2Q10 8 16 8T22 2V-7','white',4),'matrix(.74 -.41 .6 .52 0 38)'),
  // Memory: stacked banks, with indicator lights
  () => [67,51,35].map(y=>plate(y,'ice',11,.93,y!==35) +
    lights(y+21) + line(`M-35 ${y+11}l14 7.7`,'#ffffff',2,.84)).join('') +
    group(line('M-16-10H16V10H-16Z M-10-4H9M-10 3H3','white',2.6,.95),'matrix(.78 .43 -.78 .43 0 35)'),
  // Write back: place the result in a register
  () => plate(66,'gold',10,.97) + plate(60,'gold',7,.95,true) +
    line('M-23 58 -23 63 0 76 23 63 23 58','#ef9228',3) +
    path('M-23 40 -15 35 0 35 -8 40Z M4 40 12 35 23 35 15 40Z','#ffca76') +
    path('M-11 20 -3 15 11 15 3 20Z','#ffd390') +
    path('M3 20 11 15V35L3 40Z M15 40 23 35 4 60 -4 65Z','#ec8d24') +
    path('M-11 20H3V40H15L-4 65 -23 40H-11Z','url(#goldTop)','stroke="#fff7e4" stroke-width="1.1" stroke-linejoin="round"'),
  // Update PC: advance to a new address
  () => plate(60,'indigo',11) + plate(54,'indigo',7,.97,true) +
    [0,1].map(i => group(
      path('M-16 -12H-2L13 0V11L-2 23H-16V12L-2 0 -16 -2Z','url(#indigoSide)') +
      path('M-16-12H-2L13 0 -2 12H-16L-1 0Z','url(#indigoTop)','stroke="#ebeaff" stroke-width="1.1"') +
      path('M-16 12H-2V23H-16Z','#889bfc') + path('M-2 12 13 0V11L-2 23Z','#5268e6'),
      `translate(${-9+i*21} ${38+i*8}) skewY(-13)`)).join(''),
];
export function chip(i) {
  return `<svg class="chip" aria-hidden="true" viewBox="-64 0 128 112">
    <ellipse cx="0" cy="84" rx="55" ry="26" fill="url(#baseShadow)"/>
    ${components[i]()}</svg>`;
}
