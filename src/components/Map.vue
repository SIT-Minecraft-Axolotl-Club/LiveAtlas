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
	<!-- Note: no :class binding here, Leaflet adds its own classes to this element at runtime -->
	<div class="map" :data-real-scene-active="realSceneActive ? 'true' : undefined"
		 :style="{backgroundColor: mapBackground }" v-bind="$attrs" :aria-label="mapTitle">
		<template v-if="leaflet">
			<TileLayer v-for="[name, map] in maps" :key="name" :options="map" :leaflet="leaflet"></TileLayer>

			<TileLayerOverlay v-for="[name, overlay] in overlays" :key="name" :options="overlay" :leaflet="leaflet"></TileLayerOverlay>
			<PlayersLayer v-if="playerMarkersEnabled" :leaflet="leaflet"></PlayersLayer>
			<MarkerSetLayer v-for="[name, markerSet] in markerSets" :key="name" :markerSet="markerSet" :leaflet="leaflet"></MarkerSetLayer>

			<LogoControl v-for="logo in logoControls" :key="JSON.stringify(logo)" :options="logo" :leaflet="leaflet"></LogoControl>
			<CoordinatesControl v-if="coordinatesControlEnabled" :leaflet="leaflet"></CoordinatesControl>
			<LinkControl v-if="linkControlEnabled" :leaflet="leaflet"></LinkControl>
			<ClockControl v-if="clockControlEnabled" :leaflet="leaflet"></ClockControl>

			<LoginControl v-if="loginEnabled" :leaflet="leaflet"></LoginControl>
			<ChatControl v-if="chatBoxEnabled" :leaflet="leaflet"></ChatControl>
		</template>

		<RealSceneView v-if="realSceneEnabled && realSceneActive"></RealSceneView>
	</div>

	<MapContextMenu v-if="contextMenuEnabled && leaflet" :leaflet="leaflet"></MapContextMenu>
</template>

<script lang="ts">
import {computed, ref, defineComponent, onUnmounted, watch} from "vue";
import {CRS, LatLng, LatLngBounds, PanOptions, ZoomPanOptions} from 'leaflet';
import {LiveAtlasLocation, LiveAtlasPlayer, LiveAtlasMapViewTarget} from "@/index";
import {useStore} from '@/store';
import {nonReactiveState} from '@/store/state';
import {MutationTypes} from "@/store/mutation-types";
import TileLayer from "@/components/map/layer/TileLayer.vue";
import PlayersLayer from "@/components/map/layer/PlayersLayer.vue";
import MarkerSetLayer from "@/components/map/layer/MarkerSetLayer.vue";
import CoordinatesControl from "@/components/map/control/CoordinatesControl.vue";
import ClockControl from "@/components/map/control/ClockControl.vue";
import LinkControl from "@/components/map/control/LinkControl.vue";
import ChatControl from "@/components/map/control/ChatControl.vue";
import LogoControl from "@/components/map/control/LogoControl.vue";
import LiveAtlasLeafletMap from "@/leaflet/LiveAtlasLeafletMap";
import {LoadingControl} from "@/leaflet/control/LoadingControl";
import MapContextMenu from "@/components/map/MapContextMenu.vue";
import LoginControl from "@/components/map/control/LoginControl.vue";
import TileLayerOverlay from "@/components/map/layer/TileLayerOverlay.vue";
import RealSceneView from "@/components/map/RealSceneView.vue";
import {createRealSceneTarget, getRealSceneConfig} from "@/util/realScene";

export default defineComponent({
	components: {
		TileLayerOverlay,
		MapContextMenu,
		TileLayer,
		PlayersLayer,
		MarkerSetLayer,
		CoordinatesControl,
		ClockControl,
		LinkControl,
		ChatControl,
		LogoControl,
		LoginControl,
		RealSceneView
	},

	setup() {
		const store = useStore(),
			leaflet = undefined as any,

			maps = computed(() => store.state.maps),
			overlays = computed(() => store.state.currentMap?.overlays),
			markerSets = computed(() => store.state.markerSets),
			configuration = computed(() => store.state.configuration),

			playerMarkersEnabled = computed(() => store.getters.playerMarkersEnabled),
			coordinatesControlEnabled = computed(() => store.getters.coordinatesControlEnabled),
			clockControlEnabled = computed(() => store.getters.clockControlEnabled),
			linkControlEnabled = computed(() => store.state.components.linkControl),
			realSceneEnabled = computed(() => !!getRealSceneConfig()),
			realSceneActive = computed(() => store.state.realSceneActive),
			chatBoxEnabled = computed(() => store.state.components.chatBox),
			loginEnabled = computed(() => store.state.components.login),
			contextMenuEnabled = computed(() => !store.state.ui.disableContextMenu),
			logoControls = computed(() => store.state.components.logoControls),

			currentWorld = computed(() => store.state.currentWorld),
			currentMap = computed(() => store.state.currentMap),
			mapBackground = computed(() => store.getters.mapBackground),

			followTarget = computed(() => store.state.followTarget),
			viewTarget = computed(() => store.state.viewTarget),
			parsedUrl = computed(() => store.state.parsedUrl),

			//Location and zoom to pan to upon next projection change
			scheduledView = ref<LiveAtlasMapViewTarget|null>(null),
			pendingPopupCleanup = undefined as (() => void) | undefined,

			mapTitle = computed(() => store.state.messages.mapTitle);

		//The real scene view owns the viewport: hide the map sidebar/buttons while it is active
		watch(realSceneActive, value => {
			document.body.classList.toggle('real-scene-active', !!value);
		}, {immediate: true});
		onUnmounted(() => document.body.classList.remove('real-scene-active'));

		return {
			leaflet,
			maps,
			overlays,
			markerSets,
			configuration,

			playerMarkersEnabled,
			coordinatesControlEnabled,
			clockControlEnabled,
			linkControlEnabled,
			realSceneEnabled,
			realSceneActive,
			chatBoxEnabled,
			loginEnabled,
			contextMenuEnabled,

			logoControls,
			followTarget,
			viewTarget,
			parsedUrl,
			mapBackground,

			currentWorld,
			currentMap,

			scheduledView,
			pendingPopupCleanup,

			mapTitle
		}
	},

	watch: {
		followTarget: {
			handler(newValue, oldValue) {
				//Following a player only applies to the map view, ignore it while the real scene is showing
				if (newValue && useStore().state.realSceneActive) {
					return;
				}

				if (newValue) {
					this.updateFollow(newValue, !oldValue || newValue.name !== oldValue.name);
				}
			},
			deep: true
		},
		viewTarget: {
			handler(newValue) {
				if (newValue) {
					const store = useStore();

					//While the real scene is showing, view targets teleport the real scene instead of panning the map
					if (store.state.realSceneActive) {
						store.commit(MutationTypes.CLEAR_VIEW_TARGET, undefined);

						if (!('min' in newValue.location)) {
							store.commit(MutationTypes.SET_REAL_SCENE_TARGET,
								createRealSceneTarget(newValue.location));
						}

						return;
					}

					//Immediately clear if on the correct world, to allow repeated panning
					if (this.currentWorld && (!newValue.location.world || newValue.location.world === this.currentWorld.name)) {
						store.commit(MutationTypes.CLEAR_VIEW_TARGET, undefined);
					}

					this.setView(newValue);
				}
			},
			deep: true
		},
		realSceneActive(newValue) {
			if (newValue && this.leaflet) {
				this.leaflet.closePopup();
			}
		},
		currentMap(newValue, oldValue) {
			const store = useStore();

			if(newValue) {
				//Changing the map always returns to the regular map view
				if (store.state.realSceneActive) {
					store.commit(MutationTypes.SET_REAL_SCENE_ACTIVE, false);
				}

				store.state.currentMapProvider!.populateMap(newValue);

				if(this.leaflet) {
					let viewTarget = this.scheduledView;

					if(!viewTarget && oldValue) {
						viewTarget = {location: oldValue.latLngToLocation(this.leaflet.getCenter(), 64) as LiveAtlasLocation};
					} else if(!viewTarget) {
						viewTarget = {location: {x: 0, y: 0, z: 0} as LiveAtlasLocation};
					}

					viewTarget.options = {
						animate: false,
						noMoveStart: false,
					}

					this.setView(viewTarget);
					this.scheduledView = null;
				}
			}
		},
		currentWorld(newValue, oldValue) {
			const store = useStore();

			if(newValue) {
				store.state.currentMapProvider!.populateWorld(newValue);
				let viewTarget = this.scheduledView || {} as LiveAtlasMapViewTarget;

				// Abort if follow target is present, to avoid panning twice
				if(store.state.followTarget && store.state.followTarget.location.world === newValue.name) {
					return;
				// Abort if pan target is present, to avoid panning to the wrong place.
				// Also clear it to allow repeated panning.
				} else if(store.state.viewTarget && store.state.viewTarget.location.world === newValue.name) {
					store.commit(MutationTypes.CLEAR_VIEW_TARGET, undefined);
					return;
				// Otherwise pan to url location, if present
				} else if(store.state.parsedUrl?.location) {
					viewTarget.location = store.state.parsedUrl.location;

					//Determine initial zoom
					if(!oldValue) {
						if(typeof store.state.parsedUrl?.zoom !== 'undefined') { //Zoom from URL
							viewTarget.zoom = store.state.parsedUrl?.zoom;
						} else if(typeof store.state.currentMap?.defaultZoom !== 'undefined') { //Map default zoom
							viewTarget.zoom = store.state.currentMap?.defaultZoom;
						} else { //Global default zoom
							viewTarget.zoom = store.state.configuration.defaultZoom;
						}
					}

					store.commit(MutationTypes.CLEAR_PARSED_URL, undefined);
				// Otherwise pan to world center
				} else {
					viewTarget.location = store.state.currentMap?.center || newValue.center;
				}

				if(viewTarget.zoom == null) {
					if(typeof store.state.currentMap?.defaultZoom !== 'undefined') { //Map default zoom
						viewTarget.zoom = store.state.currentMap?.defaultZoom;
					} else { //Global default zoom
						viewTarget.zoom = store.state.configuration.defaultZoom;
					}
				}

				//Set pan location for when the projection changes
				this.scheduledView = viewTarget;
			}
		},
		parsedUrl: {
			handler(newValue) {
				if(!newValue || !this.currentMap || !this.leaflet) {
					return;
				}

				this.setView({
					location: {...newValue.location, world: newValue.world},
					map: newValue.map,
					zoom: newValue.zoom,
					options: {
						animate: false,
						noMoveStart: true,
					}
				});
			},
			deep: true,
		}
	},

	mounted() {
		this.leaflet = new LiveAtlasLeafletMap(this.$el.nextElementSibling, Object.freeze({
			zoom: this.configuration.defaultZoom,
			center: new LatLng(0, 0),
			fadeAnimation: false,
			zoomAnimation: true,
			zoomControl: true,
			preferCanvas: true,
			attributionControl: false,
			crs: CRS.Simple,
			worldCopyJump: false,
			// markerZoomAnimation: false,
		})) as LiveAtlasLeafletMap;

		window.addEventListener('keydown', this.handleKeydown);

		this.leaflet.createPane('vectors');

		this.leaflet.addControl(new LoadingControl({
			position: 'topleft',
			delayIndicator: 500,
		}));

		this.leaflet.on('moveend', () => {
			if(this.currentMap) {
				useStore().commit(MutationTypes.SET_CURRENT_LOCATION, this.currentMap
					.latLngToLocation(this.leaflet!.getCenter(), 64));
			}
		});

		this.leaflet.on('zoomend', () => {
			useStore().commit(MutationTypes.SET_CURRENT_ZOOM, this.leaflet!.getZoom());
		});
	},

	unmounted() {
		this.pendingPopupCleanup?.();
		window.removeEventListener('keydown', this.handleKeydown);
		this.leaflet.remove();
	},

	methods: {
		handleKeydown(e: KeyboardEvent) {
			if(e.key === 'Escape') {
				e.preventDefault();
				this.leaflet.getContainer().focus();
			}
		},
		openMarkerPopup(markerRef: {set: string; id: string}, expectedTarget?: LatLng) {
			this.pendingPopupCleanup?.();
			this.pendingPopupCleanup = undefined;

			if(!this.leaflet) {
				return;
			}

			const layer = nonReactiveState.markerLayers.get(markerRef.set)?.get(markerRef.id);

			if(!layer || !layer.getPopup()) {
				return;
			}

			const group = nonReactiveState.markerLayerGroups.get(markerRef.set);

			if(group && !this.leaflet.hasLayer(group)) {
				this.leaflet.addLayer(group);
			}

			if(!this.leaflet.hasLayer(layer)) {
				return;
			}

			let opened = false,
				timer: ReturnType<typeof setTimeout> | null = null;
			const leaflet = this.leaflet;

			const cleanup = () => {
				if(timer !== null) {
					clearTimeout(timer);
					timer = null;
				}
				leaflet.off('moveend', open);
				if(this.pendingPopupCleanup === cleanup) {
					this.pendingPopupCleanup = undefined;
				}
			};

			const open = () => {
				if(opened) {
					return;
				}
				opened = true;
				cleanup();
				if(leaflet.hasLayer(layer)) {
					layer.openPopup();
				}
			};

			this.pendingPopupCleanup = cleanup;

			if(expectedTarget) {
				const point = leaflet.latLngToContainerPoint(expectedTarget),
					center = leaflet.getSize().divideBy(2);

				if(point.distanceTo(center) < 2) {
					requestAnimationFrame(open);
					return;
				}
			}

			leaflet.once('moveend', open);
			timer = setTimeout(open, 450);
		},
		setView(target: LiveAtlasMapViewTarget) {
			const store = useStore(),
				currentWorld = store.state.currentWorld,
				currentMap = store.state.currentMap?.name,
				targetWorld = target.location.world ? store.state.worlds.get(target.location.world) : currentWorld;

			if(!this.leaflet) {
				console.warn('Ignoring setView as leaflet not initialised');
				return;
			}

			if(!targetWorld) {
				console.warn(`Ignoring setView with unknown world ${target.location.world}`);
				return;
			}

			if(targetWorld && (targetWorld !== currentWorld) || (target.map && currentMap !== target.map)) {
				const map = store.state.maps.get(`${targetWorld.name}_${target.map}`),
					mapName = map ? map.name : targetWorld.maps.values().next().value.name;

				this.scheduledView = target;

				try {
					store.commit(MutationTypes.SET_CURRENT_MAP, {worldName: targetWorld!.name, mapName});
				} catch(e) {
					//Clear scheduled move if change fails
					console.warn(`Failed to handle map setView`, e);
					this.scheduledView = null;
				}
			} else {
				console.debug('Moving to', JSON.stringify(target));
				this.pendingPopupCleanup?.();

				if(target.marker) {
					this.leaflet!.closePopup();
				}

				if(typeof target.zoom !== 'undefined') {
					this.leaflet!.setZoom(target.zoom, target.options as ZoomPanOptions);
				}

				let expectedTarget: LatLng | undefined;

				if('min' in target.location) { // Bounds
					this.leaflet!.fitBounds(new LatLngBounds(
						store.state.currentMap?.locationToLatLng(target.location.min) as LatLng,
						store.state.currentMap?.locationToLatLng(target.location.max) as LatLng,
					), target.options);
				} else { // Location
					expectedTarget = store.state.currentMap?.locationToLatLng(target.location) as LatLng;
					this.leaflet!.panTo(expectedTarget, target.options as PanOptions);
				}

				if(target.marker) {
					this.openMarkerPopup(target.marker, expectedTarget);
				}
			}
		},
		updateFollow(player: LiveAtlasPlayer, newFollow: boolean) {
			const store = useStore(),
				currentWorld = store.state.currentWorld;

			let map = undefined;

			if(player.hidden) {
				console.warn(`Cannot follow ${player.name}. Player is hidden from the map.`);
				return;
			}

			if(!currentWorld || currentWorld.name !== player.location.world || newFollow) {
				map = store.state.configuration.followMap;
			}

			this.setView({
				location: player.location,
				map,
				zoom: (newFollow) ? store.state.configuration.followZoom : undefined,
			});
		}
	}
})
</script>

<style lang="scss" scoped>
	@import '../scss/_mixins.scss';

	.map {
		width: 100%;
		height: 100%;
		background: transparent;
		z-index: 0;
		cursor: default;
		box-sizing: border-box;
		position: relative;

		&:focus:before {
			content: '';
			position: absolute;
			top: 0;
			right: 0;
			bottom: 0;
			left: 0;
			border: 0.2rem solid var(--outline-focus);
			display: block;
			z-index: 2000;
			pointer-events: none;
		}

		@include focus-reset {
			&:before {
				content: none;
			}
		}

		/* Hide the Leaflet controls while the real scene view mode is active */
		&[data-real-scene-active="true"] {
			::v-deep(.leaflet-control-container) {
				display: none;
			}
		}
	}
</style>
