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
import Sidebar from '@/components/Sidebar.vue';
import {useStore} from '@/store';
import {MutationTypes} from '@/store/mutation-types';
import {addWorld, clearWorlds} from './helpers';

let app: App<Element> | null = null,
	container: HTMLDivElement | null = null;

const mountSidebar = (realScene?: any) => {
	window.liveAtlasConfig = {realScene} as any;

	container = document.createElement('div');
	document.body.appendChild(container);
	app = createApp(Sidebar);
	app.mount(container);

	return container;
};

describe('Sidebar real scene button', () => {
	beforeEach(() => {
		const store = useStore();
		store.commit(MutationTypes.SET_REAL_SCENE_ACTIVE, false);
		store.commit(MutationTypes.SET_REAL_SCENE_TARGET, null);
		vi.restoreAllMocks();
	});

	afterEach(() => {
		if(app) {
			app.unmount();
			app = null;
		}

		if(container) {
			container.remove();
			container = null;
		}

		const store = useStore();
		store.commit(MutationTypes.SET_REAL_SCENE_ACTIVE, false);
		store.commit(MutationTypes.SET_REAL_SCENE_TARGET, null);
		clearWorlds();
		window.liveAtlasConfig = {} as any;
	});

	it('is not rendered when the feature is disabled', async () => {
		const el = mountSidebar(undefined);
		await nextTick();

		expect(el.querySelector('.sidebar__buttons .button--realscene')).toBeNull();
	});

	it('is the first sidebar button, before the maps button, and enters the view mode', async () => {
		const store = useStore();

		//Make the maps button visible
		addWorld('overworld', 1);
		addWorld('overworld', 1);

		const el = mountSidebar({
			url: './campus/',
			label: '实景漫游',
			controlLabel: '实景漫游',
		});
		await nextTick();

		const buttons = Array.from(el.querySelectorAll('.sidebar__buttons > button')) as HTMLButtonElement[],
			realSceneButton = el.querySelector('.sidebar__buttons .button--realscene') as HTMLButtonElement;

		expect(realSceneButton).not.toBeNull();
		expect(realSceneButton.getAttribute('aria-label')).toBe('实景漫游');
		expect(realSceneButton.getAttribute('aria-pressed')).toBe('false');

		//Entry order: real scene -> maps -> markers -> players
		expect(buttons[0]).toBe(realSceneButton);
		expect(buttons[1].classList.contains('button--maps')).toBe(true);

		realSceneButton.click();
		await nextTick();

		expect(store.state.realSceneActive).toBe(true);
		expect(store.state.realSceneTarget).not.toBeUndefined();
		expect(realSceneButton.getAttribute('aria-pressed')).toBe('true');

		//Leaving is only possible through the "back to map" button in the viewport
		realSceneButton.click();
		await nextTick();

		expect(store.state.realSceneActive).toBe(true);
	});
});
