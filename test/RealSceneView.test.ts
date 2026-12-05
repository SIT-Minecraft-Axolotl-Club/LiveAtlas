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

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createApp, nextTick} from 'vue';
import type {App} from 'vue';
import RealSceneView from '@/components/map/RealSceneView.vue';
import {useStore} from '@/store';
import {MutationTypes} from '@/store/mutation-types';
import {addWorld, clearWorlds} from './helpers';

let app: App<Element> | null = null,
	container: HTMLDivElement | null = null;

const mountView = (realScene: any) => {
	window.liveAtlasConfig = {realScene} as any;

	container = document.createElement('div');
	document.body.appendChild(container);
	app = createApp(RealSceneView);
	app.mount(container);

	return container;
};

const unmountView = () => {
	if(app) {
		app.unmount();
		app = null;
	}

	if(container) {
		container.remove();
		container = null;
	}
};

const commitScene = (active: boolean, location = {x: 128, z: -64}, name?: string) => {
	const store = useStore();

	store.commit(MutationTypes.SET_REAL_SCENE_TARGET, {
		location,
		name,
		nonce: Math.random(),
	});
	store.commit(MutationTypes.SET_REAL_SCENE_ACTIVE, active);
};

/**
 * jsdom does not create a browsing context for iframes with an external src, so stub the
 * frame documents/window used by the component for the embedded viewer.
 */
const stubFrameContext = (frame: HTMLIFrameElement) => {
	const doc = document.implementation.createHTMLDocument('campus'),
		win = {
			postMessage: vi.fn(),
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
		};

	doc.body.innerHTML = '<div class="hud-left"><button id="backToAtlas">返回地图</button></div>';

	Object.defineProperty(frame, 'contentDocument', {configurable: true, get: () => doc});
	Object.defineProperty(frame, 'contentWindow', {configurable: true, get: () => win});

	return {doc, win};
};

describe('RealSceneView', () => {
	beforeEach(() => {
		const store = useStore();
		store.commit(MutationTypes.SET_REAL_SCENE_ACTIVE, false);
		store.commit(MutationTypes.SET_REAL_SCENE_TARGET, null);
		vi.restoreAllMocks();
	});

	afterEach(() => {
		unmountView();

		const store = useStore();
		store.commit(MutationTypes.SET_REAL_SCENE_ACTIVE, false);
		store.commit(MutationTypes.SET_REAL_SCENE_TARGET, null);
		store.commit(MutationTypes.CLEAR_VIEW_TARGET, undefined);
		clearWorlds();
		window.liveAtlasConfig = {} as any;
	});

	it('renders nothing unless the view mode is active', async () => {
		const el = mountView({url: './campus/'});
		await nextTick();

		expect(el.querySelector('.real-scene-view')).toBeNull();
	});

	it('fills the map viewport with a deep linked iframe and a back to map button', async () => {
		const el = mountView({url: './campus/', label: '实景漫游', returnLabel: '返回地图'});
		await nextTick();

		commitScene(true, {x: 128.4, z: -64}, '图书馆');
		await nextTick();

		const view = el.querySelector('.real-scene-view') as HTMLElement,
			frame = el.querySelector('.real-scene-view__iframe') as HTMLIFrameElement,
			returnButton = el.querySelector('.real-scene-return') as HTMLButtonElement;

		expect(view).not.toBeNull();
		expect(frame).not.toBeNull();
		expect(frame.src).toContain('x=128');
		expect(frame.src).toContain('z=-64');
		expect(frame.src).toContain(encodeURIComponent('图书馆'));
		expect(frame.getAttribute('allow')).toBe('fullscreen; autoplay; clipboard-write; pointer-lock');
		expect(frame.getAttribute('referrerpolicy')).toBe('same-origin');
		expect(frame.getAttribute('title')).toBe('实景漫游');

		//A loading indicator is shown until the viewer has loaded
		expect(el.querySelector('.real-scene-view__loading')).not.toBeNull();

		expect(returnButton.textContent!.trim()).toBe('返回地图');

		//Hide the viewer's own embedded back button and clear the loading state on load
		const {doc: frameDocument} = stubFrameContext(frame);
		frame.dispatchEvent(new Event('load'));
		await nextTick();

		expect(el.querySelector('.real-scene-view__loading')).toBeNull();
		expect((frameDocument.getElementById('backToAtlas') as HTMLElement).style.display).toBe('none');
	});

	it('teleports an already loaded viewer through postMessage', async () => {
		const el = mountView({url: './campus/'});
		await nextTick();

		commitScene(true, {x: 1, z: 2});
		await nextTick();

		const frame = el.querySelector('.real-scene-view__iframe') as HTMLIFrameElement,
			{win} = stubFrameContext(frame);

		frame.dispatchEvent(new Event('load'));
		await nextTick();

		useStore().commit(MutationTypes.SET_REAL_SCENE_TARGET, {
			location: {x: 10, z: 20},
			name: '图书馆',
			nonce: 2,
		});
		await nextTick();

		expect(win.postMessage).toHaveBeenCalledWith(
			{type: 'pixel-campus:enter', x: 10, z: 20, name: '图书馆'},
			realSceneOriginForTest()
		);
	});

	it('always deep links to a position instead of showing the viewer lobby', async () => {
		const el = mountView({url: './campus/'});
		await nextTick();

		//No target at all: the view must still deep link somewhere
		useStore().commit(MutationTypes.SET_REAL_SCENE_ACTIVE, true);
		await nextTick();
		await nextTick();
		await nextTick();

		const frame = el.querySelector('.real-scene-view__iframe') as HTMLIFrameElement;

		expect(frame).not.toBeNull();
		expect(frame.src).toMatch(/[?&]x=-?\d+/);
		expect(frame.src).toMatch(/[?&]z=-?\d+/);
		expect(useStore().state.realSceneTarget).not.toBeUndefined();
	});

	it('leaves the view mode when the viewer posts the close message', async () => {
		const el = mountView({url: './campus/'});
		await nextTick();

		commitScene(true);
		await nextTick();

		const frame = el.querySelector('.real-scene-view__iframe') as HTMLIFrameElement,
			{win} = stubFrameContext(frame);

		frame.dispatchEvent(new Event('load'));
		await nextTick();

		//Ignore messages from other sources
		window.dispatchEvent(new MessageEvent('message', {
			data: {type: 'pixel-campus:close'},
			source: window,
		}));
		await nextTick();
		expect(useStore().state.realSceneActive).toBe(true);

		window.dispatchEvent(new MessageEvent('message', {
			data: {type: 'pixel-campus:close'},
			source: win as any,
		}));
		await nextTick();

		expect(useStore().state.realSceneActive).toBe(false);
		expect(el.querySelector('.real-scene-view')).toBeNull();
		expect(el.querySelector('.real-scene-view__iframe')).toBeNull();

		//The back to map button also exits the view mode
		commitScene(true);
		await nextTick();
		(el.querySelector('.real-scene-return') as HTMLButtonElement).click();
		await nextTick();
		expect(useStore().state.realSceneActive).toBe(false);
	});

	it('syncs the visitor 3D position back to the 2D map when returning via button, close message, or M key', async () => {
		const store = useStore();
		addWorld('overworld', 1);
		store.commit(MutationTypes.SET_CURRENT_MAP, {worldName: 'overworld_0', mapName: 'map_0'});

		const el = mountView({url: './campus/', returnLabel: '返回地图'});
		await nextTick();

		commitScene(true, {x: 10, z: 20});
		await nextTick();

		const frame = el.querySelector('.real-scene-view__iframe') as HTMLIFrameElement,
			{win} = stubFrameContext(frame);

		frame.dispatchEvent(new Event('load'));
		await nextTick();

		//Viewer reports updated 3D position while roaming
		window.dispatchEvent(new MessageEvent('message', {
			data: {type: 'pixel-campus:position', x: 185.6, z: -92.3},
			source: win as any,
		}));
		await nextTick();

		//Pressing M returns to the 2D map centered on the latest 3D position
		window.dispatchEvent(new KeyboardEvent('keydown', {code: 'KeyM', key: 'm', cancelable: true}));
		await nextTick();

		expect(store.state.realSceneActive).toBe(false);
		expect(store.state.viewTarget?.location).toMatchObject({world: 'overworld_0', x: 186, z: -92});

		//Close message carrying final coordinates also syncs the 2D map
		store.commit(MutationTypes.CLEAR_VIEW_TARGET, undefined);
		commitScene(true, {x: 10, z: 20});
		await nextTick();

		const frame2 = el.querySelector('.real-scene-view__iframe') as HTMLIFrameElement,
			{win: win2} = stubFrameContext(frame2);

		window.dispatchEvent(new MessageEvent('message', {
			data: {type: 'pixel-campus:close', x: -45, z: 312},
			source: win2 as any,
		}));
		await nextTick();

		expect(store.state.realSceneActive).toBe(false);
		expect(store.state.viewTarget?.location).toMatchObject({world: 'overworld_0', x: -45, z: 312});
	});
});

const realSceneOriginForTest = () => new URL('./campus/', document.baseURI).origin;
