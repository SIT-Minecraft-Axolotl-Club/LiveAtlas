<!--
  - Copyright 2022 James Lyne
  -
  - Licensed under the Apache License, Version 2.0 (the "License");
  - you may not use this file except in compliance with the License.
  - You may obtain a copy of the License at
  -
  - http://www.apache.org/licenses/LICENSE-2.0
  -
  - Unless required by applicable law or agreed to in writing, software
  - distributed under the License is distributed on an "AS IS" BASIS,
  - WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
  - See the License for the specific language governing permissions and
  - limitations under the License.
  -->

<template>
	<div v-if="enabled && active" class="real-scene-view">
		<iframe v-if="src" ref="frame" class="real-scene-view__iframe" :src="src" :title="label"
				allow="fullscreen; autoplay; clipboard-write; pointer-lock"
				referrerpolicy="same-origin" @load="onLoad"></iframe>
		<div v-if="loading" class="real-scene-view__loading" role="status" aria-live="polite">
			<span class="real-scene-view__spinner" aria-hidden="true"></span>
			<span>{{ loadingTitle }}</span>
		</div>
		<button class="real-scene-return" type="button"
				:title="returnLabel" :aria-label="returnLabel" @click="exitRealScene">
			<span>{{ returnLabel }}</span>
		</button>
	</div>
</template>

<script lang="ts">
import {computed, defineComponent, onMounted, onUnmounted, ref, watch} from "vue";
import {LiveAtlasRealSceneTarget} from "@/index";
import {useStore} from "@/store";
import {MutationTypes} from "@/store/mutation-types";
import {
	createRealSceneTarget,
	exitRealScene,
	getRealSceneConfig,
	REAL_SCENE_CLOSE_MESSAGE,
	realSceneEnterMessage,
	realSceneOrigin,
	realSceneUrl
} from "@/util/realScene";

export default defineComponent({
	name: 'RealSceneView',

	setup() {
		const store = useStore(),
			config = getRealSceneConfig(),
			enabled = !!config,
			label = config ? config.label : '',
			returnLabel = config ? config.returnLabel : '',

			active = computed(() => store.state.realSceneActive),
			target = computed(() => store.state.realSceneTarget),
			loadingTitle = computed(() => store.state.messages.loadingTitle),

			frame = ref<HTMLIFrameElement | null>(null),
			src = ref(''),
			loading = ref(false),
			loaded = ref(false);

		/**
		 * The viewer shows its own embedded "back to map" button when it detects an iframe. LiveAtlas
		 * provides the return button for the view mode, so hide the duplicate. The viewer reserves
		 * top space for the host button in embedded mode.
		 */
		const hideViewerBackButton = () => {
			try {
				const backButton = frame.value?.contentDocument?.getElementById('backToAtlas') as HTMLElement | null;

				if(backButton) {
					backButton.style.display = 'none';
				}
			} catch(e) {
				//Viewer is cross-origin, nothing to hide
			}
		};

		const onLoad = () => {
			loaded.value = true;
			loading.value = false;

			hideViewerBackButton();
			frame.value?.focus();
		};

		const sendEnterMessage = (sceneTarget: LiveAtlasRealSceneTarget) => {
			frame.value?.contentWindow?.postMessage(realSceneEnterMessage(sceneTarget), realSceneOrigin());
		};

		watch([active, target], ([isActive, sceneTarget]) => {
			if(!enabled) {
				return;
			}

			if(!isActive) {
				loaded.value = false;
				loading.value = false;
				src.value = '';
				return;
			}

			if(!sceneTarget) {
				//Never show the viewer's own lobby: fall back to the current map position
				store.commit(MutationTypes.SET_REAL_SCENE_TARGET, createRealSceneTarget());
				return;
			}

			if(loaded.value) {
				//Viewer already running, teleport in place rather than reloading the whole 3D scene
				sendEnterMessage(sceneTarget);
				return;
			}

			const url = realSceneUrl(sceneTarget.location, sceneTarget.name);

			if(url !== src.value) {
				loading.value = true;
				src.value = url;
			}
		}, {immediate: true});

		const onMessage = (e: MessageEvent) => {
			if(!active.value || !frame.value || e.source !== frame.value.contentWindow) {
				return;
			}

			if(e.data && typeof e.data === 'object' && e.data.type === REAL_SCENE_CLOSE_MESSAGE) {
				exitRealScene();
			}
		};

		onMounted(() => {
			if(enabled) {
				window.addEventListener('message', onMessage);
			}
		});

		onUnmounted(() => {
			window.removeEventListener('message', onMessage);
		});

		return {
			enabled,
			label,
			returnLabel,
			active,
			frame,
			src,
			loading,
			loadingTitle,
			onLoad,
			exitRealScene
		};
	}
});
</script>

<style lang="scss" scoped>
	.real-scene-view {
		position: absolute;
		z-index: 2000;
		top: 0;
		right: 0;
		bottom: 0;
		left: 0;
		background-color: #000000;
	}

	.real-scene-view__iframe {
		display: block;
		width: 100%;
		height: 100%;
		border: none;
		background-color: #000000;
	}

	.real-scene-view__loading {
		position: absolute;
		z-index: 1;
		top: 0;
		right: 0;
		bottom: 0;
		left: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		background-color: var(--background-dark);
		color: var(--text-subtle);
		font-size: 1.6rem;
	}

	.real-scene-view__spinner {
		width: 3rem;
		height: 3rem;
		margin-bottom: 1.5rem;
		border: 0.3rem solid var(--background-light);
		border-top-color: var(--text-base);
		border-radius: 50%;
		animation: spin 1s linear infinite;
	}

	.real-scene-return {
		position: absolute;
		z-index: 2;
		top: var(--ui-element-spacing);
		left: var(--ui-element-spacing);
		display: inline-flex;
		align-items: center;
		min-height: 3.6rem;
		padding: 0.6rem 1.4rem;
		background-color: var(--background-base);
		color: var(--text-base);
		border: 0.1rem solid var(--border-color);
		border-radius: var(--border-radius);
		box-shadow: var(--box-shadow);
		font-family: Raleway, sans-serif;
		font-size: 1.4rem;
		line-height: 1.8rem;
		cursor: pointer;
		text-shadow: var(--text-shadow);
		transition: background-color 0.2s ease-in, color 0.2s ease-in;
		-webkit-tap-highlight-color: transparent;

		&:before {
			content: '←';
			margin-right: 0.6rem;
			font-size: 1.6rem;
		}

		&:hover, &:focus {
			background-color: var(--background-hover);
			color: var(--text-emphasis);
		}

		@media (max-width: 480px) {
			min-height: 3.2rem;
			padding: 0.4rem 1rem;
			font-size: 1.3rem;
		}
	}
</style>
