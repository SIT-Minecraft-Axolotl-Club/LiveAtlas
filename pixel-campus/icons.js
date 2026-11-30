const paths={
home:'<path d="m3 10 9-7 9 7v10h-6v-6H9v6H3z"/>',
map:'<path d="m3 5 6-2 6 3 6-2v15l-6 2-6-3-6 2zM9 3v15m6-12v15"/>',
trophy:'<path d="M7 3h10v5c0 4-2 6-5 6s-5-2-5-6zM7 5H3v3c0 3 2 4 5 4m9-7h4v3c0 3-2 4-5 4m-4 2v5m-5 2h10"/>',
volume:'<path d="M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8m2-11a10 10 0 0 1 0 14"/>',
muted:'<path d="M3 9h4l5-4v14l-5-4H3zM16 9l5 6m0-6-5 6"/>',
settings:'<path d="m9.5 3 .8-1h3.4l.8 2 2 1 2.1-.3 1.7 2.9-1.3 1.8v2.3l1.3 1.8-1.7 3-2.1-.3-2 1-.8 2h-3.4l-.8-2-2-1-2.1.3-1.7-3L5 11.7V9.4L3.7 7.6l1.7-2.9 2.1.3 2-1z" transform="translate(0 1)"/><circle cx="12" cy="12" r="3"/>',
pin:'<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0z"/><circle cx="12" cy="10" r="2.2"/>',
left:'<path d="m14.5 5-7 7 7 7"/>',right:'<path d="m9 5 7 7-7 7"/>',arrow:'<path d="M4 12h15m-7-7 7 7-7 7"/>',
keyboard:'<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h1m3 0h1m3 0h1m3 0h1M6 12h1m3 0h1m3 0h1m3 0h1M7 15h10"/>',
route:'<circle cx="5" cy="6" r="2"/><circle cx="19" cy="18" r="2"/><path d="M7 6h9a3 3 0 0 1 0 6H8a3 3 0 0 0 0 6h9"/>',
external:'<path d="M14 3h7v7m0-7L10 14m1-9H4v15h15v-7"/>',
camera:'<path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="4"/>',
pause:'<path d="M7 4h3v16H7zm7 0h3v16h-3z"/>',
close:'<path d="m6 6 12 12M18 6 6 18"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5.2l3.4 2.1"/>',rotate:'<rect x="6" y="3" width="12" height="18" rx="2" transform="rotate(-35 12 12)"/><path d="M2 10a10 10 0 0 1 4-7m12 18a10 10 0 0 0 4-7"/>'
};
export function icons(root=document){root.querySelectorAll('i[data-i]').forEach(i=>{i.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24">'+(paths[i.dataset.i]||'')+'</svg>'})}

