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
	<template v-if="!currentSet">
		<input v-if="markerSets.size" id="marker-sets__search" class="section__search marker-sets__search"
		       type="text" name="search" :value="searchQuery"
		       :placeholder="messageSearchPlaceholder"
		       @keydown="(e: KeyboardEvent) => e.stopImmediatePropagation()"
		       @input="onSearchInput">

		<template v-if="trimmedQuery">
			<RadioList v-if="searchResults.length" name="marker-global-search" :aria-labelledby="ariaLabelledby">
				<template v-for="item in searchResults" :key="`${item.setId}:${item.id}`">
					<input :id="`search-marker-${item.setId}-${item.id}`" type="radio" name="marker-global-search"
					       :value="item.id" @click.prevent="panToMarker(item)">
					<label :for="`search-marker-${item.setId}-${item.id}`" class="marker marker--search"
					       :title="item.marker.tooltip || messageUnnamed" @click.prevent="panToMarker(item)">
						<span class="marker_set_item">
							<img v-if="item.iconUrl" width="16" height="16" class="marker__icon" :src="item.iconUrl" alt="" />
							<SvgIcon v-else :name="item.defaultIcon" class="marker__icon"></SvgIcon>
							<span class="marker_set_item_label">{{ item.marker.tooltip || messageUnnamed }}</span>
							<span v-if="item.setLabel && item.setLabel !== item.marker.tooltip" class="marker_set_item_count">{{ item.setLabel }}</span>
						</span>
					</label>
				</template>
			</RadioList>
			<div v-else class="section__skeleton">{{ messageSearchSkeleton }}</div>
		</template>

		<RadioList ref="list" v-else name="marker-set" :aria-labelledby="ariaLabelledby">
			<template v-for="[id, markerSet] in markerSets" :key="id">
				<input :id="`marker-set-${id}`" type="radio" name="marker-set" v-model="currentSet" v-bind:value="markerSet">
				<label :for="`marker-set-${id}`" class="marker">
					<span class="marker_set_item">
						<img v-if="markerSet.iconUrl" width="16" height="16" class="marker__icon" :src="markerSet.iconUrl" alt="" />
						<SvgIcon v-else name="marker_point" class="marker__icon"></SvgIcon>
						<span class="marker_set_item_label">{{ markerSet.label || id }}</span>
						<span class="marker_set_item_count">{{ markerCounts.get(markerSet) }} 个地标</span>
					</span>
				</label>
			</template>
		</RadioList>
	</template>

	<template v-else>
		<div ref="subHeader" class="markers__header">
			<button type="button" ref="backButton" class="markers__back" @click.prevent="currentSet = undefined">
				<SvgIcon name="arrow"></SvgIcon>
			</button>
			<h3 class="markers__set">{{ currentSet.label }}</h3>
		</div>
		<MarkerList ref="submenu" :marker-set="currentSet" @keydown="onSubmenuKeydown"></MarkerList>
	</template>
</template>

<script lang="ts">
import {ComponentPublicInstance, computed, defineComponent, nextTick, onMounted, onUnmounted, ref, watch} from 'vue';
import {LiveAtlasMarker, LiveAtlasMarkerSet, LiveAtlasPathMarker, LiveAtlasPointMarker} from "@/index";
import {DynmapMarkerUpdate} from "@/dynmap";
import {useStore} from "@/store";
import {MutationTypes} from "@/store/mutation-types";
import {nonReactiveState} from "@/store/state";
import RadioList from "@/components/util/RadioList.vue";
import MarkerList from "@/components/list/MarkerList.vue";
import SvgIcon from "@/components/SvgIcon.vue";
import {LiveAtlasMarkerType, registerUpdateHandler, unregisterUpdateHandler} from "@/util/markers";
import {createRealSceneTarget} from "@/util/realScene";

interface GlobalSearchResult {
	setId: string;
	setLabel: string;
	id: string;
	marker: LiveAtlasMarker;
	iconUrl?: string;
	defaultIcon: string;
}

export default defineComponent({
	name: 'MarkerSetList',
	components: {
		SvgIcon,
		MarkerList,
		RadioList,
	},

	props: {
		markerSets: {
			type: Object as () => Map<string, LiveAtlasMarkerSet>,
			required: true
		},
		ariaLabelledby: {
			type: String,
			default: '',
		}
	},

	setup(props) {
		const store = useStore(),
			markerCounts = ref<Map<LiveAtlasMarkerSet, number>>(new Map()),
			currentSet = ref<LiveAtlasMarkerSet | undefined>(undefined),
			list = ref<ComponentPublicInstance | null>(null),
			subHeader = ref<HTMLElement | null>(null),
			backButton = ref<HTMLButtonElement | null>(null),
			searchQuery = ref(''),
			searchVersion = ref(0),
			messageSearchPlaceholder = computed(() => store.state.messages.markersSearchPlaceholder),
			messageSearchSkeleton = computed(() => store.state.messages.markersSearchSkeleton),
			messageUnnamed = computed(() => store.state.messages.markersUnnamed),
			trimmedQuery = computed(() => searchQuery.value.trim().toLowerCase());

		const defaultIconFor = (marker: LiveAtlasMarker): string => {
			switch(marker.type) {
				case LiveAtlasMarkerType.AREA: return 'marker_area';
				case LiveAtlasMarkerType.LINE: return 'marker_line';
				case LiveAtlasMarkerType.CIRCLE: return 'marker_circle';
				case LiveAtlasMarkerType.POINT:
				default:
					return 'marker_point';
			}
		};

		const searchResults = computed<GlobalSearchResult[]>(() => {
			void searchVersion.value;
			const q = trimmedQuery.value;
			if(!q) {
				return [];
			}

			const results: GlobalSearchResult[] = [];
			for(const [setId, markerSet] of props.markerSets) {
				const setLabel = markerSet.label || setId,
					setMatched = setLabel.toLowerCase().includes(q),
					markers = nonReactiveState.markers.get(setId);

				if(!markers) {
					continue;
				}

				for(const [id, marker] of markers) {
					const label = (marker.tooltip || '').toLowerCase();
					if(!setMatched && !label.includes(q)) {
						continue;
					}

					results.push({
						setId,
						setLabel,
						id,
						marker,
						iconUrl: 'iconUrl' in marker ? (marker as LiveAtlasPointMarker).iconUrl : markerSet.iconUrl,
						defaultIcon: defaultIconFor(marker),
					});

					if(results.length >= 40) {
						return results;
					}
				}
			}

			return results;
		});

		const onSearchInput = (e: Event) => {
			searchQuery.value = (e.target as HTMLInputElement).value;
		};

		const panToMarker = (item: GlobalSearchResult) => {
			const marker = item.marker;

			if(marker.type === LiveAtlasMarkerType.POINT) {
				if(store.state.realSceneActive) {
					store.commit(MutationTypes.SET_REAL_SCENE_TARGET,
						createRealSceneTarget(marker.location, marker.tooltip));
					return;
				}

				store.commit(MutationTypes.SET_VIEW_TARGET, {
					location: marker.location,
					marker: {
						set: item.setId,
						id: item.id,
					},
				});
			} else if(!store.state.realSceneActive) {
				store.commit(MutationTypes.SET_VIEW_TARGET, {
					location: (marker as LiveAtlasPathMarker).bounds,
					options: {padding: [10, 10]},
					marker: {
						set: item.setId,
						id: item.id,
					},
				});
			}

			if(store.state.ui.smallScreen) {
				store.commit(MutationTypes.SET_UI_ELEMENT_VISIBILITY, {
					element: 'markers',
					state: false,
				});
			}
		};

		const checkSets = () => {
			props.markerSets?.forEach((set) => checkSet(set));
			searchVersion.value++;
		};

		const checkSet = (set: LiveAtlasMarkerSet) => {
			const markers = nonReactiveState.markers.get(set.id),
				markerCount = markers ? markers.size : 0;

			markerCounts.value.set(set, markerCount);
		};

		const handleUpdate = (update: DynmapMarkerUpdate) => {
			const set = props.markerSets.get(update.set);
			if(set) {
				checkSet(set);
				searchVersion.value++;
			}
		};

		const onSubmenuKeydown = (e: KeyboardEvent) => {
			if(e.key === 'Backspace') {
				currentSet.value = undefined;
				e.preventDefault();
			}
		};

		const updateFocus = (newValue?: LiveAtlasMarkerSet, oldValue?: LiveAtlasMarkerSet) => {
			let focusTarget;

			if(newValue) {
				focusTarget = subHeader.value!.parentNode!.querySelector('.menu input') || backButton.value;
			} else if(oldValue) {
				focusTarget = list.value?.$el?.parentNode?.querySelector(`[id="marker-set-${oldValue.id}"]`);
			}

			if(focusTarget) {
				(focusTarget as HTMLElement).focus();
			}
		};

		watch(props.markerSets, () => checkSets());
		watch(currentSet, (newValue, oldValue) => nextTick(() => updateFocus(newValue, oldValue)));

		onMounted(() => {
			checkSets();
			registerUpdateHandler(handleUpdate);
		});
		onUnmounted(() => {
			unregisterUpdateHandler(handleUpdate);
		});

		return {
			markerCounts,
			currentSet,
			list,
			subHeader,
			backButton,
			searchQuery,
			trimmedQuery,
			searchResults,
			messageSearchPlaceholder,
			messageSearchSkeleton,
			messageUnnamed,
			onSearchInput,
			panToMarker,
			onSubmenuKeydown,
		};
	}
});
</script>

<style lang="scss" scoped>
	.markers__back {
		width: 3.2rem;
		height: 3.2rem;
		flex-grow: 0;
		margin-right: 1rem;
		transform: rotate(90deg);
	}

	.markers__header {
		display: flex;
		align-items: center;
		padding-bottom: 1rem;
		position: sticky;
		top: 4.8rem;
		background-color: var(--background-base);
		z-index: 3;
	}

	.markers__set {
		flex: 1 1 auto;
		min-width: 0;
		white-space: nowrap;
		text-overflow: ellipsis;
		overflow: hidden;
		margin: 0;
	}

	.marker-sets__search {
		top: 4.8rem !important;
	}

	.marker {
		width: 100%;
		box-sizing: border-box;
	}

	.marker_set_item {
		display: flex;
		align-items: center;
		gap: 0.7rem;
		width: 100%;
		min-width: 0;
	}

	.marker_set_item_label {
		flex: 1 1 auto;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.marker_set_item_count {
		flex: none;
		margin-left: auto;
		font-size: 1.25rem;
		color: var(--text-subtle);
		white-space: nowrap;
	}

	.marker__icon {
		flex: none;
		width: 1.6rem;
		height: 1.6rem;
	}
</style>
