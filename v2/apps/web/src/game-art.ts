const commanderColors:Record<string,string>={
 lagerta:"#9b5364",ariana:"#6d82b8",morgana:"#7653a1",freya:"#b27a3f",celine:"#4e9b91",rozhan:"#9c5d3d",
 arthur:"#6f879b",leon:"#a18a43",dragon:"#a34d37",victor:"#547b63",elric:"#685d88",kayan:"#a56e4c"
};
const commanderInitials:Record<string,string>={lagerta:"L",ariana:"A",morgana:"M",freya:"F",celine:"C",rozhan:"R",arthur:"A",leon:"L",dragon:"D",victor:"V",elric:"E",kayan:"K"};
const troopGlyphs:Record<string,string>={
 swordsman:'<path d="M48 12 55 20 39 61 31 66 34 55Z" fill="#e9dfc7" stroke="#473e32" stroke-width="3"/><path d="m26 58 18 7-8 8-16-8Z" fill="#9b7545" stroke="#473e32" stroke-width="3"/><path d="m28 73 11 7-8 8-11-8Z" fill="#6f4933"/>',
 spearman:'<path d="M50 8 59 24 50 29 41 24Z" fill="#d8d0bb" stroke="#403a32" stroke-width="3"/><path d="M50 25V85" stroke="#9b7545" stroke-width="6" stroke-linecap="round"/>',
 archer:'<path d="M27 16Q78 48 27 82" fill="none" stroke="#9b7545" stroke-width="6"/><path d="M28 49H78M69 40 79 49 69 58" fill="none" stroke="#e7ddc8" stroke-width="3"/>',
 axeman:'<path d="M48 22V86" stroke="#8c633c" stroke-width="7"/><path d="M48 19Q12 7 18 42Q32 48 48 38Q66 51 79 38Q83 10 48 19Z" fill="#c7c4bb" stroke="#51483d" stroke-width="4"/>',
 guard:'<path d="M48 10 78 22V50Q73 75 48 87Q23 75 18 50V22Z" fill="#b58b4e" stroke="#473e32" stroke-width="4"/><path d="M48 19V77M26 43H70" stroke="#eadcb8" stroke-width="5"/>',
 cavalry:'<path d="M16 63Q20 42 42 42L52 25 72 31 83 48 74 62 54 62 42 81 29 80 31 62Z" fill="#a77a4a" stroke="#493d30" stroke-width="4"/><path d="m57 27 8-14 11 12M20 61 13 48" stroke="#493d30" stroke-width="4" fill="none"/>',
 camel:'<path d="M13 60Q20 42 30 45Q39 19 49 43Q60 23 70 47Q81 46 85 63L78 71H22Z" fill="#b98b52" stroke="#493d30" stroke-width="4"/><path d="M29 68V86M69 68V86M76 49 83 30" stroke="#493d30" stroke-width="5"/>',
 knight:'<path d="M25 82V42Q25 13 49 12Q74 13 74 42V82Z" fill="#9caab3" stroke="#3e4b55" stroke-width="4"/><path d="M25 41Q49 27 74 41M35 55H63M49 41V73" stroke="#e8e3d8" stroke-width="5"/><path d="M49 12V3" stroke="#a34d37" stroke-width="6"/>',
 royal:'<path d="m16 33 16 13 16-27 16 27 16-13-8 47H24Z" fill="#d2aa50" stroke="#59452a" stroke-width="4"/><path d="M24 82H72" stroke="#f2df9a" stroke-width="5"/>',
 ram:'<path d="M12 49H84M24 36V65M72 36V65" stroke="#8c633c" stroke-width="9" stroke-linecap="round"/><path d="m82 40 10 9-10 9Z" fill="#c4c0b7" stroke="#51483d" stroke-width="3"/>',
 ballista:'<path d="M18 48H78M48 22V75" stroke="#8c633c" stroke-width="7"/><path d="M17 28Q48 62 79 28M17 28 48 49 79 28" fill="none" stroke="#c7b38c" stroke-width="5"/><path d="M48 49 86 49" stroke="#e8dfcb" stroke-width="3"/>',
 catapult:'<path d="M22 74 75 74 65 55 32 55Z" fill="#8c633c" stroke="#493d30" stroke-width="4"/><path d="M48 58 60 18 68 22 60 61" stroke="#b58b4e" stroke-width="7"/><path d="M58 19Q78 10 85 28" fill="none" stroke="#e0d7c4" stroke-width="4"/><circle cx="30" cy="79" r="9" fill="#55483b"/><circle cx="69" cy="79" r="9" fill="#55483b"/>',
 spy:'<path d="M48 10Q17 18 20 55L31 83H65L76 55Q79 18 48 10Z" fill="#45515c" stroke="#202a31" stroke-width="4"/><path d="M25 47Q48 31 71 47Q48 68 25 47Z" fill="#d7d0c1" stroke="#202a31" stroke-width="4"/><circle cx="48" cy="48" r="7" fill="#8d573c"/>'
};
const svgData=(svg:string)=>"data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg);
export function commanderArt(code:string):string{
 const color=commanderColors[code]??"#64798a",initial=commanderInitials[code]??"?";
 const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><defs><linearGradient id="bg" x2="0" y2="1"><stop stop-color="'+color+'"/><stop offset="1" stop-color="#182b3b"/></linearGradient></defs><circle cx="48" cy="48" r="46" fill="url(#bg)" stroke="#d8c08b" stroke-width="3"/><path d="M12 91Q17 66 36 63L48 72 60 63Q80 67 84 91Z" fill="#354655" stroke="#d8c08b" stroke-width="2"/><path d="M29 40Q25 16 48 15Q72 16 67 45L62 63 34 63Z" fill="#302c2b"/><ellipse cx="48" cy="43" rx="17" ry="22" fill="#bd9674"/><path d="M30 39Q28 12 48 11Q71 12 67 40L58 29 44 30 34 42Z" fill="#5b4438"/><path d="M31 35 25 23 39 15 48 10 58 15 72 23 65 36 58 27 39 27Z" fill="#b4b9b7" stroke="#34414a" stroke-width="3"/><path d="M38 46H44M53 46H59M43 58Q48 62 53 58" fill="none" stroke="#493a32" stroke-width="2.5" stroke-linecap="round"/><circle cx="48" cy="48" r="44" fill="none" stroke="#f1dfb1" stroke-opacity=".35" stroke-width="1.5"/><text x="48" y="87" font-family="Arial" font-size="10" font-weight="bold" text-anchor="middle" fill="#f5e8c7">'+initial+'</text></svg>';
 return svgData(svg);
}
export function troopArt(code:string):string{
 const glyph=troopGlyphs[code]??troopGlyphs.swordsman??"";
 return svgData('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><circle cx="48" cy="48" r="45" fill="#233747" stroke="#9e8659" stroke-width="3"/><circle cx="48" cy="48" r="37" fill="#334958" stroke="#d1b77f" stroke-opacity=".35" stroke-width="1.5"/>'+glyph+'</svg>');
}
