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

export interface LiveAtlasRealSceneEnterMessage {
	type: typeof REAL_SCENE_ENTER_MESSAGE;
	x: number;
	z: number;
	name?: string;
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
 * @returns {string} The real scene URL, or an empty string if the feature is disabled
 */
export const realSceneUrl = (location?: LiveAtlasRealSceneLocation | null, name?: string): string => {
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
 * @returns {LiveAtlasRealSceneTarget} The target, including a nonce so repeated targets are still applied
 */
export const createRealSceneTarget = (location?: LiveAtlasRealSceneLocation | null, name?: string): LiveAtlasRealSceneTarget => {
	const target = location || getCurrentLocation() || {x: 0, z: 0};

	return {
		location: {
			x: Math.round(target.x),
			z: Math.round(target.z),
		},
		name: name || undefined,
		nonce: ++targetNonce,
	};
};

/**
 * Switches the map viewport to the real scene view mode, deep linking to the given location/landmark
 * @param {?LiveAtlasRealSceneLocation} location Minecraft block location to teleport to
 * @param {?string} name Landmark name
 */
export const enterRealScene = (location?: LiveAtlasRealSceneLocation | null, name?: string): void => {
	if(!getRealSceneConfig()) {
		return;
	}

	const store = useStore();

	store.commit(MutationTypes.SET_REAL_SCENE_TARGET, createRealSceneTarget(location, name));
	store.commit(MutationTypes.SET_REAL_SCENE_ACTIVE, true);
};

/**
 * Switches the map viewport back to the regular map view, keeping the current map position/zoom
 */
export const exitRealScene = (): void => {
	useStore().commit(MutationTypes.SET_REAL_SCENE_ACTIVE, false);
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
 * Checks whether the current URL asks for the real scene view mode.
 * Supported forms: `?view=realscene`, `?realscene=1`, `#realscene` (with optional x/z/name).
 * @returns {boolean} True if the URL requests the real scene view
 */
export const hasRealSceneRoute = (): boolean => {
	const params = new URLSearchParams(window.location.search),
		hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));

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
		hash = new URLSearchParams(window.location.hash.replace(/^#/, '')),
		x = Number(params.get('x') ?? hash.get('x')),
		z = Number(params.get('z') ?? hash.get('z')),
		name = params.get('name') ?? hash.get('name') ?? undefined,
		store = useStore();

	if(Number.isFinite(x) && Number.isFinite(z)) {
		store.commit(MutationTypes.SET_REAL_SCENE_TARGET, createRealSceneTarget({x, z}, name));
	}

	store.commit(MutationTypes.SET_REAL_SCENE_ACTIVE, true);
};

/**
 * Keeps the URL hash in sync with the real scene view mode so the state is shareable/bookmarkable
 * @param {boolean} active Whether the real scene view mode is active
 */
export const syncRealSceneRoute = (active: boolean): void => {
	const url = new URL(window.location.href),
		hash = new URLSearchParams(url.hash.replace(/^#/, ''));

	if(active) {
		hash.set(ROUTE_HASH_KEY, '1');
	} else {
		hash.delete(ROUTE_HASH_KEY);
		hash.delete('x');
		hash.delete('z');
		hash.delete('name');
	}

	url.hash = hash.toString();
	window.history.replaceState({}, '', url.toString());
};
