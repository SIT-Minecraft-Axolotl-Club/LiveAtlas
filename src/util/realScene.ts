/*
 * Copyright 2022 James Lyne
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import {LiveAtlasRealSceneConfig, LiveAtlasRealSceneTarget} from "@/index";
import {useStore} from "@/store";
import {MutationTypes} from "@/store/mutation-types";

/**
 * PostMessage type sent by the embedded real scene viewer to request closing the real scene view
 * @type {string}
 */
export const REAL_SCENE_CLOSE_MESSAGE = 'pixel-campus:close';

/**
 * PostMessage type sent by the embedded real scene viewer once its first 3D frame has rendered
 * @type {string}
 */
export const REAL_SCENE_READY_MESSAGE = 'pixel-campus:ready';

/**
 * PostMessage type sent by the embedded real scene viewer to report the visitor's latest 3D position
 * @type {string}
 */
export const REAL_SCENE_POSITION_MESSAGE = 'pixel-campus:position';

/**
 * PostMessage type accepted by the embedded real scene viewer to teleport to a location
 * @type {string}
 */
export const REAL_SCENE_ENTER_MESSAGE = 'pixel-campus:enter';

const defaultLabel = 'Real scene',
	defaultReturnLabel = 'Back to map';

let targetNonce = 0;

export interface LiveAtlasRealSceneLocation {
	x: number;
	z: number;
}

export interface LiveAtlasRealSceneOptions {
	exact?: boolean;
	fly?: boolean;
}

export interface LiveAtlasRealSceneEnterMessage {
	type: typeof REAL_SCENE_ENTER_MESSAGE;
	x: number;
	z: number;
	name?: string;
	exact?: boolean;
	fly?: boolean;
}

/**
 * Gets the real scene configuration from window.liveAtlasConfig, if the feature is enabled
 * @returns The resolved configuration, or null if the feature is disabled/unconfigured
 */
export const getRealSceneConfig = (): Required<LiveAtlasRealSceneConfig> | null => {
	const config = window.liveAtlasConfig?.realScene;

	if(!config || typeof config.url !== 'string' || !config.url.trim() || config.enabled === false) {
		return null;
	}

	const label = config.label || defaultLabel;

	return {
		enabled: true,
		url: config.url,
		label,
		controlLabel: config.controlLabel || label,
		markerLabel: config.markerLabel || label,
		returnLabel: config.returnLabel || defaultReturnLabel,
	};
};

/**
 * Builds the URL of the real scene viewer, optionally for a given map location/landmark
 * @param {?LiveAtlasRealSceneLocation} location Minecraft block location to deep link to
 * @param {?string} name Landmark name to include in the URL
 * @param {?LiveAtlasRealSceneOptions} options Optional spawn flags (exact coordinate / flight mode)
 * @returns {string} The real scene URL, or an empty string if the feature is disabled
 */
export const realSceneUrl = (
	location?: LiveAtlasRealSceneLocation | null,
	name?: string,
	options?: LiveAtlasRealSceneOptions
): string => {
	const config = getRealSceneConfig();

	if(!config) {
		return '';
	}

	const url = new URL(config.url, document.baseURI);

	if(location) {
		url.searchParams.set('x', Math.round(location.x).toString());
		url.searchParams.set('z', Math.round(location.z).toString());
	}

	if(name) {
		url.searchParams.set('name', name);
	}

	if(options?.exact) {
		url.searchParams.set('exact', '1');
	}

	if(options?.fly) {
		url.searchParams.set('fly', '1');
	}

	return url.toString();
};

/**
 * Gets the current map centre, falling back to the centre of the current map/world
 * @returns The current map location, or null if no map is loaded
 */
const getCurrentLocation = (): LiveAtlasRealSceneLocation | null => {
	const store = useStore(),
		location = store.state.currentLocation;

	if(location && Number.isFinite(location.x) && Number.isFinite(location.z)) {
		return {x: location.x, z: location.z};
	}

	const center = store.state.currentMap?.center || store.state.currentWorld?.center;

	if(center && Number.isFinite(center.x) && Number.isFinite(center.z)) {
		return {x: center.x, z: center.z};
	}

	return null;
};

/**
 * Creates a real scene target for the given location, or the current map centre when omitted
 * @param {?LiveAtlasRealSceneLocation} location Minecraft block location to teleport to
 * @param {?string} name Landmark name
 * @param {?LiveAtlasRealSceneOptions} options Optional spawn flags (exact coordinate / flight mode)
 * @returns {LiveAtlasRealSceneTarget} The target, including a nonce so repeated targets are still applied
 */
export const createRealSceneTarget = (
	location?: LiveAtlasRealSceneLocation | null,
	name?: string,
	options?: LiveAtlasRealSceneOptions
): LiveAtlasRealSceneTarget => {
	const target = location || getCurrentLocation() || {x: 0, z: 0};

	return {
		location: {
			x: Math.round(target.x),
			z: Math.round(target.z),
		},
		name: name || undefined,
		...(options?.exact ? {exact: true} : {}),
		...(options?.fly ? {fly: true} : {}),
		nonce: ++targetNonce,
	};
};

/**
 * Switches the map viewport to the real scene view mode, deep linking to the given location/landmark
 * @param {?LiveAtlasRealSceneLocation} location Minecraft block location to teleport to
 * @param {?string} name Landmark name
 * @param {?LiveAtlasRealSceneOptions} options Optional spawn flags (exact coordinate / flight mode)
 */
export const enterRealScene = (
	location?: LiveAtlasRealSceneLocation | null,
	name?: string,
	options?: LiveAtlasRealSceneOptions
): void => {
	if(!getRealSceneConfig()) {
		return;
	}

	const store = useStore();

	store.commit(MutationTypes.SET_REAL_SCENE_TARGET, createRealSceneTarget(location, name, options));
	store.commit(MutationTypes.SET_REAL_SCENE_ACTIVE, true);
};

/**
 * Switches the map viewport back to the regular map view, optionally panning the 2D map
 * to the visitor's final 3D coordinates when provided.
 * @param {?LiveAtlasRealSceneLocation} syncLocation Optional final 3D (x, z) location to center the 2D map on
 */
export const exitRealScene = (syncLocation?: LiveAtlasRealSceneLocation | null): void => {
	const store = useStore();
	store.commit(MutationTypes.SET_REAL_SCENE_ACTIVE, false);

	if(syncLocation && Number.isFinite(syncLocation.x) && Number.isFinite(syncLocation.z) && store.state.currentWorld) {
		store.commit(MutationTypes.SET_VIEW_TARGET, {
			location: {
				world: store.state.currentWorld.name,
				x: Math.round(syncLocation.x),
				y: 64,
				z: Math.round(syncLocation.z),
			},
			options: {
				animate: true,
			},
		});
	}
};

/**
 * Builds the postMessage payload used to teleport an already loaded real scene viewer
 * @param {LiveAtlasRealSceneTarget} target The real scene target
 * @returns {LiveAtlasRealSceneEnterMessage} The message payload
 */
export const realSceneEnterMessage = (target: LiveAtlasRealSceneTarget): LiveAtlasRealSceneEnterMessage => ({
	type: REAL_SCENE_ENTER_MESSAGE,
	x: Math.round(target.location.x),
	z: Math.round(target.location.z),
	...(target.name ? {name: target.name} : {}),
	...(target.exact ? {exact: true} : {}),
	...(target.fly ? {fly: true} : {}),
});

/**
 * Gets the origin of the configured real scene viewer, used as the postMessage target origin
 * @returns {string} The viewer origin
 */
export const realSceneOrigin = (): string => {
	const config = getRealSceneConfig();

	if(!config) {
		return window.location.origin;
	}

	try {
		return new URL(config.url, document.baseURI).origin;
	} catch(e) {
		return window.location.origin;
	}
};

const ROUTE_HASH_KEY = 'realscene';

/**
 * Splits a URL hash into an optional raw LiveAtlas map segment (e.g. `world;flat;0,64,0;2`)
 * and trailing key=value route parameters so URLSearchParams never percent-encodes LiveAtlas's
 * semicolon-delimited hash format.
 */
const splitRealSceneHash = (rawHash: string): {mapSegment: string; params: URLSearchParams} => {
	const cleaned = rawHash.replace(/^#/, '');

	if(!cleaned) {
		return {mapSegment: '', params: new URLSearchParams()};
	}

	const amp = cleaned.indexOf('&'),
		first = amp >= 0 ? cleaned.slice(0, amp) : cleaned,
		rest = amp >= 0 ? cleaned.slice(amp + 1) : '';

	if(!first.includes('=') && first !== ROUTE_HASH_KEY) {
		return {mapSegment: first, params: new URLSearchParams(rest)};
	}

	return {mapSegment: '', params: new URLSearchParams(cleaned)};
};

/**
 * Checks whether the current URL asks for the real scene view mode.
 * Supported forms: `?view=realscene`, `?realscene=1`, `#realscene` (with optional x/z/name).
 * @returns {boolean} True if the URL requests the real scene view
 */
export const hasRealSceneRoute = (): boolean => {
	const params = new URLSearchParams(window.location.search),
		{params: hash} = splitRealSceneHash(window.location.hash);

	return params.get('view') === 'realscene' || params.get('realscene') === '1' || hash.has(ROUTE_HASH_KEY);
};

/**
 * Enters the real scene view mode when the page was opened with a real scene URL.
 * Optional x/z/name parameters deep link straight to a landmark.
 */
export const applyRealSceneRoute = (): void => {
	if(!getRealSceneConfig() || !hasRealSceneRoute()) {
		return;
	}

	const params = new URLSearchParams(window.location.search),
		{params: hash} = splitRealSceneHash(window.location.hash),
		rawX = params.get('x') ?? hash.get('x'),
		rawZ = params.get('z') ?? hash.get('z'),
		x = rawX !== null && rawX.trim() !== '' ? Number(rawX) : NaN,
		z = rawZ !== null && rawZ.trim() !== '' ? Number(rawZ) : NaN,
		name = params.get('name') ?? hash.get('name') ?? undefined,
		exact = (params.get('exact') ?? hash.get('exact')) === '1',
		fly = (params.get('fly') ?? hash.get('fly')) === '1',
		store = useStore();

	if(Number.isFinite(x) && Number.isFinite(z)) {
		store.commit(MutationTypes.SET_REAL_SCENE_TARGET, createRealSceneTarget({x, z}, name, {exact, fly}));
	}

	store.commit(MutationTypes.SET_REAL_SCENE_ACTIVE, true);
};

/**
 * Keeps the URL hash in sync with the real scene view mode so the state is shareable/bookmarkable,
 * while preserving LiveAtlas's `#world;map;x,y,z;zoom` segment verbatim.
 * @param {boolean} active Whether the real scene view mode is active
 */
export const syncRealSceneRoute = (active: boolean): void => {
	const url = new URL(window.location.href),
		{mapSegment, params: hash} = splitRealSceneHash(url.hash);

	if(active) {
		hash.set(ROUTE_HASH_KEY, '1');
	} else {
		hash.delete(ROUTE_HASH_KEY);
		hash.delete('x');
		hash.delete('z');
		hash.delete('name');
		hash.delete('exact');
		hash.delete('fly');

		if(url.searchParams.get('view') === 'realscene' || url.searchParams.get('realscene') === '1') {
			url.searchParams.delete('view');
			url.searchParams.delete('realscene');
			url.searchParams.delete('x');
			url.searchParams.delete('z');
			url.searchParams.delete('name');
			url.searchParams.delete('exact');
			url.searchParams.delete('fly');
		}
	}

	const queryTail = hash.toString();
	url.hash = mapSegment && queryTail
		? `${mapSegment}&${queryTail}`
		: (mapSegment || queryTail);
	window.history.replaceState({}, '', url.toString());
};
