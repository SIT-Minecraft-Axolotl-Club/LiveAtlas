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

import {beforeEach, describe, expect, it, vi} from 'vitest';
import {
	applyRealSceneRoute,
	createRealSceneTarget,
	enterRealScene,
	exitRealScene,
	getRealSceneConfig,
	hasRealSceneRoute,
	realSceneEnterMessage,
	realSceneUrl,
	syncRealSceneRoute
} from '@/util/realScene';
import {useStore} from '@/store';
import {MutationTypes} from '@/store/mutation-types';

const setRealSceneConfig = (realScene?: any) => {
	window.liveAtlasConfig = {realScene} as any;
};

const resetRealSceneState = () => {
	const store = useStore();
	store.commit(MutationTypes.SET_REAL_SCENE_ACTIVE, false);
	store.commit(MutationTypes.SET_REAL_SCENE_TARGET, null);
	store.commit(MutationTypes.SET_CURRENT_LOCATION, {x: 0, y: 64, z: 0});
};

describe('realScene', () => {
	beforeEach(() => {
		setRealSceneConfig(undefined);
		resetRealSceneState();
		vi.restoreAllMocks();
	});

	it('is disabled without a url or when enabled is false', () => {
		expect(getRealSceneConfig()).toBeNull();

		setRealSceneConfig({url: '   '});
		expect(getRealSceneConfig()).toBeNull();

		setRealSceneConfig({url: './campus/', enabled: false});
		expect(getRealSceneConfig()).toBeNull();
	});

	it('resolves defaults from the label', () => {
		setRealSceneConfig({url: './campus/'});
		expect(getRealSceneConfig()).toEqual({
			enabled: true,
			url: './campus/',
			label: 'Real scene',
			controlLabel: 'Real scene',
			markerLabel: 'Real scene',
			returnLabel: 'Back to map',
		});

		setRealSceneConfig({
			url: './campus/',
			label: '实景漫游',
			controlLabel: '实景',
			markerLabel: '进入实景',
			returnLabel: '返回地图',
		});
		expect(getRealSceneConfig()).toMatchObject({
			label: '实景漫游',
			controlLabel: '实景',
			markerLabel: '进入实景',
			returnLabel: '返回地图',
		});
	});

	it('builds deep links and preserves existing query params', () => {
		setRealSceneConfig({url: './campus/?embed=1'});

		const url = new URL(realSceneUrl({x: 12.6, z: -3.4}, '图书馆'));

		expect(url.searchParams.get('embed')).toBe('1');
		expect(url.searchParams.get('x')).toBe('13');
		expect(url.searchParams.get('z')).toBe('-3');
		expect(url.searchParams.get('name')).toBe('图书馆');
		expect(url.searchParams.get('exact')).toBeNull();
		expect(url.searchParams.get('fly')).toBeNull();

		const exactUrl = new URL(realSceneUrl({x: 42.2, z: -88.7}, undefined, {exact: true, fly: true}));
		expect(exactUrl.searchParams.get('x')).toBe('42');
		expect(exactUrl.searchParams.get('z')).toBe('-89');
		expect(exactUrl.searchParams.get('exact')).toBe('1');
		expect(exactUrl.searchParams.get('fly')).toBe('1');
		expect(realSceneUrl()).toBe(new URL('./campus/?embed=1', document.baseURI).toString());
	});

	it('creates targets around the current map location', () => {
		const store = useStore();

		store.commit(MutationTypes.SET_CURRENT_LOCATION, {x: 128.4, y: 64, z: -64.6});

		expect(createRealSceneTarget()).toMatchObject({location: {x: 128, z: -65}});
		expect(createRealSceneTarget({x: 1.2, z: 2.8}, '图书馆')).toMatchObject({
			location: {x: 1, z: 3},
			name: '图书馆',
		});

		//Repeated targets get a new nonce so they are still applied
		expect(createRealSceneTarget().nonce).not.toBe(createRealSceneTarget().nonce);
	});

	it('enters and exits the real scene view mode through the store', () => {
		const store = useStore();

		setRealSceneConfig({url: './campus/'});
		store.commit(MutationTypes.SET_CURRENT_LOCATION, {x: 10, y: 64, z: 20});

		enterRealScene({x: 3, z: 4}, '图书馆');

		expect(store.state.realSceneActive).toBe(true);
		expect(store.state.realSceneTarget).toMatchObject({
			location: {x: 3, z: 4},
			name: '图书馆',
		});

		exitRealScene();

		expect(store.state.realSceneActive).toBe(false);
		expect(store.state.realSceneTarget).toBeUndefined();
	});

	it('does nothing when the feature is disabled', () => {
		enterRealScene({x: 1, z: 2});

		expect(useStore().state.realSceneActive).toBe(false);
	});

	it('builds teleport messages for the embedded viewer', () => {
		expect(realSceneEnterMessage({
			location: {x: 128.4, z: -64.6},
			name: '图书馆',
			nonce: 1,
		})).toEqual({type: 'pixel-campus:enter', x: 128, z: -65, name: '图书馆'});

		expect(realSceneEnterMessage({
			location: {x: 1, z: 2},
			nonce: 1,
		})).toEqual({type: 'pixel-campus:enter', x: 1, z: 2});

		expect(realSceneEnterMessage({
			location: {x: 50.4, z: -120.6},
			exact: true,
			fly: true,
			nonce: 2,
		})).toEqual({type: 'pixel-campus:enter', x: 50, z: -121, exact: true, fly: true});
	});

	it('syncs the real scene route hash without corrupting LiveAtlas map hashes', () => {
		window.history.replaceState({}, '', '/#world;flat;-49,64,-298;1');

		syncRealSceneRoute(true);
		expect(window.location.hash).toBe('#world;flat;-49,64,-298;1&realscene=1');
		expect(hasRealSceneRoute()).toBe(true);

		syncRealSceneRoute(false);
		expect(window.location.hash).toBe('#world;flat;-49,64,-298;1');
		expect(hasRealSceneRoute()).toBe(false);
	});

	it('applies and clears ?view=realscene query routes cleanly', () => {
		const store = useStore();
		setRealSceneConfig({url: './campus/'});
		window.history.replaceState({}, '', '/?view=realscene&x=12&z=-34&exact=1&fly=1&name=%E5%9B%BE%E4%B9%A6%E9%A6%86');

		expect(hasRealSceneRoute()).toBe(true);
		applyRealSceneRoute();
		expect(store.state.realSceneActive).toBe(true);
		expect(store.state.realSceneTarget).toMatchObject({
			location: {x: 12, z: -34},
			name: '图书馆',
			exact: true,
			fly: true,
		});

		syncRealSceneRoute(false);
		expect(window.location.search).toBe('');
		expect(window.location.hash).toBe('');
		expect(hasRealSceneRoute()).toBe(false);
	});
});
