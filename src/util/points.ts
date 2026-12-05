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

import {LeafletMouseEvent} from "leaflet";
import {LiveAtlasPointMarker} from "@/index";
import {GenericIcon} from "@/leaflet/icon/GenericIcon";
import {GenericMarker} from "@/leaflet/marker/GenericMarker";
import {enterRealScene, getRealSceneConfig} from "@/util/realScene";
import '@/assets/icons/real_scene.svg';

/**
 * Creates a {@link GenericMarker} with the given options
 * @param {LiveAtlasPointMarker} options Marker options
 * @param {Function} converter Function for projecting the marker location onto the map
 * @return The created GenericMarker
 */
export const createPointLayer = (options: LiveAtlasPointMarker, converter: Function): GenericMarker => {
	const marker = new GenericMarker(converter(options.location), options);

	marker.on('click', (e: LeafletMouseEvent) => {
		if(!e.target.getPopup() || e.target.isPopupOpen()) {
			e.target._map.panTo(e.target.getLatLng());
		}
	});

	if(options.popup) {
		marker.bindPopup(() => createPopup(options));
	}

	return marker;
};

/**
 * Updates or creates a {@link GenericMarker} with the given options
 * @param {?GenericMarker} marker Optional existing GenericMarker to update
 * @param {LiveAtlasPointMarker} options Marker options
 * @param {Function} converter Function for projecting the marker location onto the map
 * @returns The created or updated GenericMarker
 */
export const updatePointLayer = (marker: GenericMarker | undefined, options: LiveAtlasPointMarker, converter: Function): GenericMarker => {
	if (!marker) {
		return createPointLayer(options, converter);
	}

	const oldLocation = marker.getLatLng(),
		newLocation = converter(options.location);

	if(!oldLocation.equals(newLocation)) {
		marker.setLatLng(newLocation);
	}

	if(marker instanceof GenericMarker) {
		const icon = marker.getIcon();

		if(icon && icon instanceof GenericIcon) {
			icon.update({
				iconUrl: options.iconUrl,
				label: options.tooltipHTML || options.tooltip,
				iconSize: options.iconSize,
				iconAnchor: options.iconAnchor,
				isHtml: !!options.tooltipHTML,
			});
		}
	}

	marker.closePopup();
	marker.unbindPopup();

	if(options.popup) {
		marker.bindPopup(() => createPopup(options));
	}

	return marker;
};

/**
 * Creates a popup element for the given marker
 * @param {LiveAtlasPointMarker} options Marker options
 * @returns {HTMLSpanElement} The marker element
 * @private
 */
const createPopup = (options: LiveAtlasPointMarker) => {
	const popup = document.createElement('span'),
		realSceneConfig = getRealSceneConfig();

	if (options.popup) {
		popup.classList.add('MarkerPopup');
		popup.insertAdjacentHTML('afterbegin', options.popup);

		popup.querySelectorAll('img').forEach(img => {
			img.loading = 'lazy';
			img.decoding = 'async';
		});

		popup.querySelectorAll('a[href]').forEach(link => {
			if (!link.getAttribute('target')) {
				link.setAttribute('target', '_blank');
				link.setAttribute('rel', 'noopener noreferrer');
			}
		});
	}

	if (realSceneConfig && options.location) {
		const realSceneButton = document.createElement('button');

		realSceneButton.type = 'button';
		realSceneButton.className = 'real-scene-button';
		realSceneButton.title = realSceneConfig.markerLabel;
		realSceneButton.innerHTML = `
		<svg class="svg-icon" aria-hidden="true">
		  <use xlink:href="#icon--real_scene" />
		</svg>`;
		realSceneButton.appendChild(document.createTextNode(realSceneConfig.markerLabel));

		realSceneButton.addEventListener('click', e => {
			e.preventDefault();
			e.stopPropagation();
			enterRealScene(options.location, options.tooltip);
		});

		// Keep the entry point at the top of the popup: landmark descriptions can be long enough to scroll.
		popup.prepend(realSceneButton);
	}

	return popup;
}
