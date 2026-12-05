const paths={
 map:'<path d="m3 5 6-2 6 3 6-2v15l-6 2-6-3-6 2zM9 3v15m6-12v15"/>',
 close:'<path d="m6 6 12 12M18 6 6 18"/>',
 rotate:'<rect x="6" y="3" width="12" height="18" rx="2" transform="rotate(-35 12 12)"/><path d="M2 10a10 10 0 0 1 4-7m12 18a10 10 0 0 0 4-7"/>'
};
export function icons(root=document){root.querySelectorAll('i[data-i]').forEach(i=>{i.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24">'+(paths[i.dataset.i]||'')+'</svg>'})}
