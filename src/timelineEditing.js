/*******************************************************************************
 *
 * This file is part of the LGS1920/timeline project.
 *
 * File: timelineEditing.js
 *
 * Author : LGS1920 Team
 * email: studio@lgs1920.fr
 *
 * Created on: 2026-09-14
 * Last modified: 2026-12-18
 *
 *
 * Copyright © 2026 LGS1920
 ******************************************************************************/

import {
    clipsOverlap,
    cloneRows,
    hasClipOverlaps,
    maximumClipEnd,
    removeClipFromRows,
    resolveClipInterval,
} from './timelineClipData.js'
import {sameTimelineValue} from './timelineState.js'

export {
    clipsOverlap,
    cloneRows,
    hasClipOverlaps,
    maximumClipEnd,
    normalizeClipLayout,
    removeClipFromRows,
    resolveClipInterval,
} from './timelineClipData.js'

/**
 * Snap a time value to the nearest ruler unit when it is close enough.
 *
 * @param {number} time - Time value in seconds.
 * @param {Object} options - Snap configuration.
 * @param {number} options.majorSeconds - Duration of one ruler unit.
 * @param {number} options.thresholdSeconds - Maximum distance allowed for snapping.
 * @returns {number} Snapped or unchanged time value.
 */
export const snapTimeToMajorUnit = (time, {majorSeconds, thresholdSeconds} = {}) => {
    const value = Number(time)
    const unit = Number(majorSeconds)
    const threshold = Number(thresholdSeconds)
    if (!Number.isFinite(value) || !Number.isFinite(unit) || unit <= 0 || !Number.isFinite(threshold) || threshold < 0) return value
    const snapped = Math.round(value / unit) * unit
    return Math.abs(snapped - value) <= threshold + 1e-9 ? Number(snapped.toFixed(6)) : value
}

/**
 * Snap the edited edge, or the closest edge during a move, to a ruler unit.
 *
 * @param {Object} options - Clip interval and snap configuration.
 * @param {number} options.start - Proposed clip start in seconds.
 * @param {number} options.end - Proposed clip end in seconds.
 * @param {'move'|'resize'} options.mode - Interaction mode.
 * @param {'start'|'end'|null} options.edge - Resized edge.
 * @param {number} options.majorSeconds - Duration of one ruler unit.
 * @param {number} options.thresholdSeconds - Maximum distance allowed for snapping.
 * @returns {{start: number, end: number}} Snapped clip interval.
 */
export const snapClipToMajorUnits = ({start, end, mode, edge, majorSeconds, thresholdSeconds}) => {
    const interval = {start: Number(start), end: Number(end)}
    if (mode === 'resize') {
        if (edge === 'start') {
            interval.start = snapTimeToMajorUnit(interval.start, {majorSeconds, thresholdSeconds})
        } else if (edge === 'end') {
            interval.end = snapTimeToMajorUnit(interval.end, {majorSeconds, thresholdSeconds})
        }
        return interval
    }

    const duration = interval.end - interval.start
    const unit = Number(majorSeconds)
    const threshold = Number(thresholdSeconds)
    if (!Number.isFinite(unit) || unit <= 0 || !Number.isFinite(threshold) || threshold < 0) return interval
    const candidates = [
        {edge: 'start', target: Math.round(interval.start / unit) * unit},
        {edge: 'end', target: Math.round(interval.end / unit) * unit},
    ]
    candidates.forEach(candidate => {
        candidate.distance = Math.abs(candidate.target - (candidate.edge === 'start' ? interval.start : interval.end))
    })
    candidates.sort((left, right) => left.distance - right.distance)
    const nearest = candidates[0]
    if (!nearest || nearest.distance > threshold + 1e-9) return interval
    const target = nearest.target
    return nearest.edge === 'start'
        ? {start: target, end: target + duration}
        : {start: target - duration, end: target}
}

/**
 * Snap an edited interval to nearby clip boundaries or the playhead.
 *
 * @param {Object} options - Proposed interval, edit mode, targets and tolerance.
 * @param {(interval: Object, target: Object) => boolean} [options.isValid] - Optional candidate validator.
 * @param {number} [options.thresholdPixels] - Maximum pixel distance allowed for snapping.
 * @param {number} [options.pixelsPerSecond] - Current timeline scale in pixels per second.
 * @param {{start: number, end: number}} [options.previousInterval] - Previous unsnapped interval during a move.
 * @param {string|null} [options.crossingTrackId] - Different target track whose clip boundaries may be crossed during the move.
 * @returns {Object|null} Magnetized interval or null outside the tolerance.
 */
const resolveClipTargetSnap = ({start, end, mode, edge, targets, thresholdSeconds, thresholdPixels, pixelsPerSecond, previousInterval, crossingTrackId, isValid}) => {
    const intervalStart = Number(start)
    const intervalEnd = Number(end)
    const threshold = Number(thresholdSeconds)
    if (!Number.isFinite(intervalStart) || !Number.isFinite(intervalEnd) || !Number.isFinite(threshold) || threshold < 0) return null
    const edges = mode === 'resize' ? [edge] : ['start', 'end']
    let nearest = null
    edges.forEach(side => targets.forEach(target => {
        const numericTarget = Number(target && typeof target === 'object' ? target.time : target)
        if (!Number.isFinite(numericTarget) || numericTarget < 0) return
        const delta = numericTarget - (side === 'start' ? intervalStart : intervalEnd)
        const distancePixels = Math.abs(delta) * Number(pixelsPerSecond)
        const withinPixelThreshold = Number.isFinite(Number(thresholdPixels))
            && Number.isFinite(distancePixels)
            && distancePixels <= Number(thresholdPixels) + 1e-9
        const previousEdge = side === 'start' ? Number(previousInterval?.start) : Number(previousInterval?.end)
        const crossedTarget = mode === 'move'
            && target && typeof target === 'object'
            && target.clipId !== null
            && target.clipId !== undefined
            && crossingTrackId !== null
            && crossingTrackId !== undefined
            && String(target.trackId) === String(crossingTrackId)
            && Number.isFinite(previousEdge)
            && (previousEdge - numericTarget) * ((side === 'start' ? intervalStart : intervalEnd) - numericTarget) <= 0
            && Math.abs(previousEdge - numericTarget) > 1e-9
        if (withinPixelThreshold === false && !crossedTarget && Math.abs(delta) > threshold + 1e-9) return
        if (mode === 'move' && intervalStart + delta < 0) return
        const round = value => Number(Number(value).toFixed(6))
        const interval = mode !== 'resize'
            ? {start: round(intervalStart + delta), end: round(intervalEnd + delta)}
            : side === 'start'
                ? {start: round(intervalStart + delta), end: round(intervalEnd)}
                : {start: round(intervalStart), end: round(intervalEnd + delta)}
        const targetMetadata = {
            side,
            delta,
            targetTime: numericTarget,
            targetClipId: target && typeof target === 'object' ? target.clipId ?? null : null,
            targetEdge: target && typeof target === 'object' ? target.edge ?? null : null,
            targetKind: target && typeof target === 'object'
                ? target.kind ?? (target.clipId === null || target.clipId === undefined ? 'target' : 'clip')
                : 'target',
            targetMarkerId: target && typeof target === 'object' ? target.markerId ?? null : null,
        }
        if (typeof isValid === 'function' && !isValid(interval, targetMetadata)) return
        if (nearest === null || Math.abs(delta) < Math.abs(nearest.delta)) {
            nearest = targetMetadata
        }
    }))
    if (!nearest) return null
    const round = value => Number(Number(value).toFixed(6))
    const interval = mode !== 'resize'
        ? {start: round(intervalStart + nearest.delta), end: round(intervalEnd + nearest.delta)}
        : nearest.side === 'start'
            ? {start: round(intervalStart + nearest.delta), end: round(intervalEnd)}
            : {start: round(intervalStart), end: round(intervalEnd + nearest.delta)}
    return {...interval, ...nearest}
}

/**
 * Snap an edited interval to nearby clip boundaries or the playhead.
 *
 * @param {Object} options - Proposed interval, edit mode, targets and tolerance.
 * @returns {Object|null} Magnetized interval or null outside the tolerance.
 */
export const snapClipToTargets = options => {
    const result = resolveClipTargetSnap(options)
    if (!result) return null
    return {start: result.start, end: result.end}
}

/**
 * Resolve the collision policy for a track.
 *
 * @param {Object} timeline - Timeline configuration.
 * @param {Object} track - Target track.
 * @returns {'allow'|'prevent'|'ripple'} Collision policy.
 */
const resolveCollisionPolicy = (timeline, track, mode = 'move') => {
    const policy = mode === 'resize'
        ? track?.resizeCollisionPolicy ?? timeline?.resizeCollisionPolicy ?? timeline?.collisionPolicy ?? 'prevent'
        : track?.collisionPolicy ?? timeline?.collisionPolicy ?? 'prevent'
    return ['allow', 'prevent', 'ripple'].includes(policy) ? policy : 'prevent'
}

/**
 * Determine whether a track accepts a clip kind.
 *
 * @param {Object} track - Target track.
 * @param {Object} clip - Clip being placed.
 * @param {Object} [options] - Placement mode options.
 * @param {'move'|'resize'} [options.mode='move'] - Requested placement mode.
 * @returns {boolean} Whether the clip can be placed.
 */
export const trackAcceptsClip = (track, clip, {mode = 'move'} = {}) => {
    const readOnlyResize = mode === 'resize'
        && track?.clipResizable === true
        && clip?.editable !== false
        && clip?.resizable !== false
    if (!track || (track.editable === false && !readOnlyResize) || track.droppable === false || track.acceptsClips === false) return false
    if (!Array.isArray(track.accepts) || track.accepts.length === 0) return true
    return track.accepts.includes(clip?.kind)
}

/**
 * Shift overlapping clips to the right while preserving their durations.
 *
 * @param {Array} clips - Clips on one track.
 * @param {Object} proposedClip - Clip anchored at the requested insertion time.
 * @returns {Array} Layout with overlaps resolved by ripple.
 */
const rippleClips = (clips, proposedClip) => {
    let previousEnd = proposedClip.end
    const shifted = clips.filter(clip => clip.id !== proposedClip.id)
        .sort((left, right) => left.start - right.start)
        .map(clip => {
            if (clip.end <= proposedClip.start) return clip
            const start = Math.max(clip.start, previousEnd)
            const end = start + (clip.end - clip.start)
            previousEnd = end
            return {...clip, start, end}
        })
    return [...shifted, proposedClip].sort((left, right) => left.start - right.start)
}

/**
 * Ripple clips after the edited clip when its end edge is resized.
 *
 * @param {Object} options - Resize ripple options.
 * @param {Array} options.clips - Clips on the target track including the edited clip.
 * @param {Object} options.originalClip - Clip before the resize.
 * @param {Object} options.proposedClip - Clip after the resize.
 * @param {'start'|'end'} options.edge - Resized edge.
 * @returns {Array} Resized and rippled clips.
 */
export const rippleResizedClips = ({clips, originalClip, proposedClip, edge}) => {
    const original = resolveClipInterval(originalClip)
    const proposed = resolveClipInterval(proposedClip)
    const isShortening = edge === 'start'
        ? proposed.start > original.start + 1e-9
        : proposed.end < original.end - 1e-9
    const editedSide = clips
        .filter(value => value.id !== proposedClip.id)
        .map(value => ({value, interval: resolveClipInterval(value)}))
        .filter(({interval}) => edge === 'start'
            ? interval.end <= original.start
            : interval.start >= original.end)
        .sort((left, right) => edge === 'start'
            ? right.interval.end - left.interval.end
            : left.interval.start - right.interval.start)
    let boundary = edge === 'start' ? proposed.start : proposed.end
    const rippled = editedSide.map(({value, interval}) => {
        const touchesOriginalBoundary = edge === 'start'
            ? Math.abs(interval.end - original.start) <= 1e-9
            : Math.abs(interval.start - original.end) <= 1e-9
        if (isShortening && touchesOriginalBoundary) {
            const duration = interval.duration
            const end = edge === 'start' ? boundary : boundary + duration
            const start = edge === 'start' ? end - duration : boundary
            boundary = edge === 'start' ? start : end
            return {...value, start, end}
        }
        const touchesBoundary = edge === 'start'
            ? interval.end <= boundary + 1e-9
            : interval.start >= boundary - 1e-9
        if (touchesBoundary) {
            boundary = edge === 'start' ? interval.start : interval.end
            return value
        }
        const duration = interval.duration
        const end = edge === 'start' ? boundary : boundary + duration
        const start = edge === 'start' ? end - duration : boundary
        boundary = edge === 'start' ? start : end
        return {...value, start, end}
    })
    const rippledById = new Map(rippled.map(value => [value.id, value]))
    return clips.map(value => value.id === proposedClip.id
        ? proposedClip
        : rippledById.get(value.id) ?? value)
        .sort((left, right) => resolveClipInterval(left).start - resolveClipInterval(right).start)
}

/**
 * Expand a clip to the free interval between its nearest neighbors.
 *
 * @param {Object} options - Clip extension options.
 * @param {Object} options.clip - Clip to expand.
 * @param {Array} options.otherClips - Other clips on the same track.
 * @param {number} options.durationSeconds - Current timeline duration.
 * @returns {Object} Expanded clip interval.
 */
export const resolveClipExtension = ({clip, otherClips, durationSeconds} = {}) => {
    const current = resolveClipInterval(clip)
    const timelineEnd = Math.max(0, Number(durationSeconds) || 0)
    const previousEnd = (Array.isArray(otherClips) ? otherClips : [])
        .map(resolveClipInterval)
        .filter(interval => interval.end <= current.start)
        .reduce((maximum, interval) => Math.max(maximum, interval.end), 0)
    const nextStart = (Array.isArray(otherClips) ? otherClips : [])
        .map(resolveClipInterval)
        .filter(interval => interval.start >= current.end)
        .reduce((minimum, interval) => Math.min(minimum, interval.start), timelineEnd)
    return {
        start: previousEnd,
        end: Math.max(previousEnd, nextStart),
    }
}

/**
 * Fit a proposed clip into the free interval of a track.
 *
 * @param {Object} options - Placement options.
 * @param {Object} options.clip - Proposed clip.
 * @param {Array} options.otherClips - Other clips on the target track.
 * @param {'move'|'resize'} options.mode - Interaction mode.
 * @param {'start'|'end'|null} options.edge - Resized edge.
 * @param {number} options.minimumDuration - Minimum duration in seconds.
 * @param {number} options.maximumEnd - Latest permitted end in seconds.
 * @returns {Object|null} Fitted clip or null when no valid interval remains.
 */
const fitClipToFreeInterval = ({clip, otherClips, mode, edge, minimumDuration, maximumEnd}) => {
    const proposed = resolveClipInterval(clip)
    const ordered = otherClips
        .map(value => ({clip: value, interval: resolveClipInterval(value)}))
        .sort((left, right) => left.interval.start - right.interval.start)
    let start = proposed.start
    let end = Math.min(proposed.end, maximumEnd)

    if (mode === 'resize' && edge === 'start') {
        const blockingClips = ordered.filter(({interval}) => (
            interval.start < proposed.end && interval.end > proposed.start
        ))
        start = Math.max(start, ...blockingClips.map(({interval}) => interval.end), 0)
    } else if (mode === 'resize' && edge === 'end') {
        const nextClip = ordered.find(({interval}) => (
            interval.start >= proposed.start && interval.start < proposed.end
        ))
        if (nextClip) end = Math.min(end, nextClip.interval.start)
    } else {
        // A move never trims media to make it fit a smaller gap.
        if (proposed.end > maximumEnd || otherClips.some(value => clipsOverlap(value, clip))) return null
    }

    if (end - start < minimumDuration - 1e-9 || end <= start) return null
    const fitted = Object.assign({}, clip, {start, end})
    return otherClips.some(value => clipsOverlap(value, fitted)) ? null : fitted
}

/**
 * Create the clip editing controller used by the timeline custom element.
 *
 * @param {Object} options - Controller dependencies.
 * @returns {Object} Clip editing operations.
 */
export const createTimelineClipEditor = ({
    getRows,
    getTimelineConfig,
    getProjectionDurationMillis,
    getMajorRulerUnit,
    getTimeAtClientX,
    getTrackAtClientY,
    getRangeEndFollowsDuration,
    getRangeStartMillis,
    getRangeEndMillis,
    getCurrentTimeMillis,
    getMarkers,
    setRangeEndMillis,
    setRows,
    setInteractionDurationMillis,
    emit,
    emitBefore = () => ({defaultPrevented: false}),
    emitAfter = () => {},
    render,
}) => {
    /** Resolve explicit limits together with the linked parent's interval. */
    const clipBounds = (clip, rows = getRows(), parentClip = null) => {
        const bounds = clip.bounds === 'range'
            ? {start: getRangeStartMillis() / 1000, end: getRangeEndMillis() / 1000}
            : clip.bounds === 'parent' ? null : clip.bounds
        if (clip.relativeTo == null) return clip.bounds === 'parent' ? {} : bounds
        const parent = parentClip ?? findClipEntry(rows, clip.relativeTo)?.clip
        if (!parent) return {}
        if (!bounds) return {start: parent.start, end: parent.end}
        return {
            start: Math.max(bounds.start, parent.start),
            end: Math.min(bounds.end, parent.end),
        }
    }

    /** Include both limits in the normal magnetic snapping rules. */
    const boundTargets = clip => {
        const bounds = clipBounds(clip)
        return bounds ? [bounds.start, bounds.end] : []
    }

    /** Reject invalid limits and intervals that cannot fit in the requested window. */
    const fitsBounds = (clip, bounds) => bounds == null || (
        Number.isFinite(bounds.start) && Number.isFinite(bounds.end)
        && bounds.start >= 0 && bounds.end > bounds.start
        && clip.start >= bounds.start - 1e-9 && clip.end <= bounds.end + 1e-9
    )

    /** Resolve parent moves from the original layout so repeated previews never accumulate offsets. */
    const followParents = (baseRows, rows, editedId) => {
        const clips = rows.flatMap(row => row.actions ?? [])
        if (!clips.some(clip => clip.relativeTo != null || clip.bounds === 'parent')) return rows
        const original = new Map(baseRows.flatMap(row => (row.actions ?? []).map(clip => [clip.id, clip])))
        const proposed = new Map(clips.map(clip => [clip.id, clip]))
        const resolved = new Map()
        /** A pending null entry also detects cycles in the parent chain. */
        const resolve = clip => {
            if (resolved.has(clip.id)) return resolved.get(clip.id)
            resolved.set(clip.id, null)
            let next = clip
            if (clip.relativeTo != null) {
                const parent = proposed.get(clip.relativeTo)
                const moved = parent && resolve(parent)
                if (!moved) return null
                const before = original.get(clip.id)
                const previousParent = original.get(parent.id)
                if (before && previousParent && clip.id !== editedId && moved.start !== previousParent.start) {
                    const delta = moved.start - previousParent.start
                    next = {...clip, start: before.start + delta, end: before.end + delta}
                }
                const childChanged = before && (clip.start !== before.start || clip.end !== before.end)
                const parentChanged = previousParent
                    && (moved.start !== previousParent.start || moved.end !== previousParent.end)
                const shouldConstrain = clip.id === editedId || childChanged || parentChanged
                    || !previousParent || clip.bounds === 'parent'
                const bounds = clipBounds(next, rows, moved)
                if (shouldConstrain && bounds && !fitsBounds(next, bounds)) {
                    const duration = next.end - next.start
                    const latestStart = bounds.end - duration
                    if (latestStart < bounds.start - 1e-9) return null
                    const start = Math.max(bounds.start, Math.min(next.start, latestStart))
                    next = {...next, start, end: start + duration}
                    if (!fitsBounds(next, bounds)) return null
                }
                if (shouldConstrain && (next.start < 0 || !fitsBounds(next, bounds))) return null
            } else if (clip.bounds === 'parent') return null
            resolved.set(clip.id, next)
            return next
        }
        if (!clips.every(resolve)) return null
        const linked = rows.map(row => {
            const actions = (row.actions ?? []).map(clip => resolved.get(clip.id))
            return actions.some((clip, index) => clip !== row.actions[index])
                ? {...row, actions: actions.sort((a, b) => a.start - b.start)}
                : row
        })
        return linked.some(row => hasClipOverlaps(row.actions ?? [])) ? null : linked
    }

    const resizeRippleHistory = new Map()

    /**
     * Build a normalized clip placement layout for one track.
     *
     * @param {Array} clips - Track clips.
     * @returns {Array} Normalized placement layout.
     */
    const clipLayout = clips => (clips ?? [])
        .map(clip => [String(clip.id), Number(clip.start), Number(clip.end)])
        .sort((left, right) => left[0].localeCompare(right[0]))

    /**
     * Build the key used to retain one resize ripple history.
     *
     * @param {string} trackId - Track identifier.
     * @param {string} clipId - Resized clip identifier.
     * @param {'start'|'end'} edge - Resized edge.
     * @returns {string} History key.
     */
    const resizeRippleHistoryKey = (trackId, clipId, edge) => `${String(trackId)}:${String(clipId)}:${edge}`

    /**
     * Resolve the retained baseline for a resize that can be reversed.
     *
     * @param {Array} rows - Current timeline rows.
     * @param {string} trackId - Track identifier.
     * @param {string} clipId - Clip identifier.
     * @param {'start'|'end'} edge - Resized edge.
     * @returns {Object|null} Retained resize history when it still matches the current layout.
     */
    const resolveResizeHistory = (rows, trackId, clipId, edge) => {
        const history = resizeRippleHistory.get(resizeRippleHistoryKey(trackId, clipId, edge))
        const row = rows.find(value => value.id === trackId)
        if (!history || !row || !sameTimelineValue(history.resultLayout, clipLayout(row.actions))) return null
        return history
    }

    /**
     * Retain a committed resize layout for a possible reverse resize.
     *
     * @param {Object} options - Resize result options.
     * @param {Array} options.baseRows - Rows before the committed resize.
     * @param {Object} options.result - Committed resize result.
     * @param {string} options.clipId - Resized clip identifier.
     * @param {'start'|'end'} options.edge - Resized edge.
     */
    const recordResizeResult = ({baseRows, result, clipId, edge}) => {
        if (!result) return
        const before = findClipEntry(baseRows, clipId)
        const after = findClipEntry(result.rows, clipId)
        if (!before || !after || before.row.id !== after.row.id) return
        const key = resizeRippleHistoryKey(before.row.id, clipId, edge)
        const currentLayout = clipLayout(before.row.actions)
        const previous = resizeRippleHistory.get(key)
        const baseline = previous && sameTimelineValue(previous.resultLayout, currentLayout)
            ? previous
            : {
                baselineClips: cloneRows([{actions: before.row.actions}])[0].actions,
                baselineClip: Object.assign({}, before.clip),
            }
        resizeRippleHistory.set(key, {
            baselineClips: baseline.baselineClips,
            baselineClip: baseline.baselineClip,
            resultLayout: clipLayout(after.row.actions),
        })
    }

    /**
     * Resolve the original edge boundary retained for a resize chain.
     *
     * @param {Object} options - Resize lookup options.
     * @param {Array} options.rows - Current timeline rows.
     * @param {string} options.trackId - Track identifier.
     * @param {string} options.clipId - Clip identifier.
     * @param {'start'|'end'} options.edge - Resized edge.
     * @returns {{start: number, end: number, clip: Object}|null} Original resize boundary.
     */
    const getResizeBaseline = ({rows, trackId, clipId, edge}) => {
        const history = resolveResizeHistory(rows, trackId, clipId, edge)
        if (!history) return null
        const interval = resolveClipInterval(history.baselineClip)
        return {start: interval.start, end: interval.end, clip: Object.assign({}, history.baselineClip)}
    }

    /**
     * Find a clip and its owning track in a row collection.
     *
     * @param {Array} rows - Timeline rows.
     * @param {string} identifier - Clip identifier.
     * @returns {{row: Object, clip: Object}|null} Matching clip entry.
     */
    const findClipEntry = (rows, identifier) => {
        for (const row of rows) {
            const clip = (row.actions ?? []).find(value => value.id === identifier)
            if (clip) return {row, clip}
        }
        return null
    }

    /**
     * Resolve the minimum duration allowed for a clip.
     *
     * @param {Object} track - Owning track.
     * @param {Object} clip - Timeline clip.
     * @returns {number} Minimum duration in seconds.
     */
    const minimumClipDuration = (track, clip) => {
        const timeline = getTimelineConfig()
        const configured = Number(clip?.minDuration ?? track?.minClipDuration ?? timeline.minClipDuration)
        return Number.isFinite(configured) && configured > 0 ? configured : 1 / (Number(timeline.fps) > 0 ? Number(timeline.fps) : 30)
    }

    /**
     * Resolve the magnetic snap configuration for the current ruler.
     *
     * @param {Object} [options] - Snap options.
     * @param {boolean} [options.secondary=false] - Use the secondary ruler unit.
     * @returns {{majorSeconds: number, thresholdPixels: number, releaseThresholdPixels: number, pixelsPerSecond: number, thresholdSeconds: number, releaseThresholdSeconds: number}|null} Snap configuration.
     */
    const resolveSnap = ({secondary = false} = {}) => {
        const timeline = getTimelineConfig()
        if (timeline.snap === false) return null
        const unit = getMajorRulerUnit?.()
        const requestedSeconds = secondary ? Number(unit?.minorSeconds) : Number(unit?.seconds)
        const requestedPixels = secondary ? Number(unit?.minorPixels) : Number(unit?.pixels)
        const majorSeconds = requestedSeconds > 0 ? requestedSeconds : Number(unit?.seconds)
        const pixels = requestedPixels > 0 ? requestedPixels : Number(unit?.pixels)
        if (!Number.isFinite(majorSeconds) || majorSeconds <= 0 || !Number.isFinite(pixels) || pixels <= 0) return null
        const configuredPixels = Number(timeline.snapThresholdPixels)
        const thresholdPixels = Number.isFinite(configuredPixels) && configuredPixels >= 0 ? configuredPixels : 8
        const configuredReleasePixels = Number(timeline.snapReleaseThresholdPixels)
        const releaseThresholdPixels = Number.isFinite(configuredReleasePixels) && configuredReleasePixels >= thresholdPixels
            ? configuredReleasePixels
            : Math.max(thresholdPixels + 4, thresholdPixels * 1.5)
        return {
            majorSeconds,
            thresholdPixels,
            releaseThresholdPixels,
            pixelsPerSecond: pixels / majorSeconds,
            thresholdSeconds: (thresholdPixels / pixels) * majorSeconds,
            releaseThresholdSeconds: (releaseThresholdPixels / pixels) * majorSeconds,
        }
    }

    /**
     * Resolve controlled marker positions as magnetic snap targets.
     *
     * @returns {Array} Marker snap targets in seconds.
     */
    const markerSnapTargets = excludeMarkerId => (Array.isArray(getMarkers?.()) ? getMarkers() : [])
        .filter(marker => String(marker?.id) !== String(excludeMarkerId)
            && marker?.snap !== false && Number.isFinite(Number(marker?.timeMillis)))
        .map(marker => ({
            time: Number(marker.timeMillis) / 1000,
            kind: 'marker',
            markerId: marker.id,
        }))

    /**
     * Snap a cut position to the same targets used by clip movement.
     *
     * @param {Object} options - Cut position and pointer state.
     * @param {number} options.time - Proposed cut time in seconds.
     * @param {string|number} options.clipId - Clip being cut.
     * @param {PointerEvent} [options.event] - Pointer event controlling modifiers.
     * @returns {{time: number, targetTime: number|null, kind: string|null}} Snapped cut position.
     */
    const snapCutTime = ({time, clipId, excludeMarkerId, event, secondary = false} = {}) => {
        const value = Number(time)
        if (!Number.isFinite(value)) return {time: value, targetTime: null, kind: null}
        const snap = resolveSnap({secondary: secondary || event?.shiftKey === true})
        if (!snap || event?.altKey === true) return {time: value, targetTime: null, kind: null}
        const targets = [
            {time: 0, kind: 'target'},
            {time: Number(getCurrentTimeMillis?.()) / 1000, kind: 'target'},
            ...markerSnapTargets(excludeMarkerId),
        ]
        getRows().forEach(row => (row.actions ?? []).forEach(clip => {
            if (String(clip.id) === String(clipId)) return
            const interval = resolveClipInterval(clip)
            targets.push({time: interval.start, kind: 'clip', clipId: clip.id, edge: 'start'})
            targets.push({time: interval.end, kind: 'clip', clipId: clip.id, edge: 'end'})
        }))
        const nearestTarget = targets
            .filter(target => Number.isFinite(Number(target.time)) && Number(target.time) >= 0)
            .map(target => ({...target, distance: Math.abs(Number(target.time) - value)}))
            .filter(target => target.distance <= snap.thresholdSeconds + 1e-9)
            .sort((left, right) => left.distance - right.distance)[0]
        if (nearestTarget) {
            return {
                time: Number(Number(nearestTarget.time).toFixed(6)),
                targetTime: Number(nearestTarget.time),
                kind: nearestTarget.kind,
                targetMarkerId: nearestTarget.markerId ?? null,
            }
        }
        const rulerTime = Math.round(value / snap.majorSeconds) * snap.majorSeconds
        if (Math.abs(rulerTime - value) <= snap.thresholdSeconds + 1e-9) {
            return {
                time: Number(rulerTime.toFixed(6)),
                targetTime: Number(rulerTime.toFixed(6)),
                kind: 'ruler',
            }
        }
        return {time: value, targetTime: null, kind: null, targetMarkerId: null}
    }

    /**
     * Place a clip on a track and apply the track collision policy.
     *
     * @param {Object} options - Placement options.
     * @param {Array} options.baseRows - Rows before the interaction.
     * @param {Object} options.clip - Clip with proposed bounds.
     * @param {string} options.targetTrackId - Target track identifier.
     * @param {'move'|'resize'} [options.mode='move'] - Interaction mode.
     * @param {'start'|'end'|null} [options.edge=null] - Resized edge.
     * @param {boolean} [options.previewOnly=false] - Allow an invalid overlap for visual preview.
     * @returns {{rows: Array, durationMillis: number}|null} Proposed state.
     */
    const place = ({baseRows, clip, targetTrackId, mode = 'move', edge = null, previewOnly = false}) => {
        const timeline = getTimelineConfig()
        const target = baseRows.find(row => row.id === targetTrackId)
        if (!target || !trackAcceptsClip(target, clip, {mode})) return null
        const {start, end} = resolveClipInterval(clip)
        if (!Number.isFinite(Number(clip.start)) || !Number.isFinite(Number(clip.end)) || Number(clip.start) < 0 || end <= start) return null
        const source = findClipEntry(baseRows, clip.id)
        const readOnlyResize = mode === 'resize'
            && source?.row.id === target.id
            && source.row.clipResizable === true
        if (source && ((source.row.editable === false && !readOnlyResize) || source.clip.editable === false)) return null
        if (mode === 'resize' && source?.clip.resizable === false) return null

        const rowsWithoutClip = removeClipFromRows(baseRows, clip.id)
        const originalClip = target.actions?.find(value => value.id === clip.id) ?? clip
        const targetAfterRemoval = rowsWithoutClip.find(row => row.id === targetTrackId)
        const policy = previewOnly ? 'allow' : resolveCollisionPolicy(timeline, target, mode)
        const minimumDuration = minimumClipDuration(target, clip)
        const durationPolicy = timeline.durationPolicy ?? 'extend'
        const baseDurationMillis = Number(getProjectionDurationMillis()) || 0
        const extendsDuration = durationPolicy !== 'fixed'
            && (mode !== 'resize' || timeline.resizeExtendsDuration !== false)
        const latestEnd = extendsDuration ? Infinity : baseDurationMillis / 1000
        if (end - start < minimumDuration - 1e-9) return null
        const proposedClip = Object.assign({}, clip, {start, end})
        const bounds = clipBounds(clip, baseRows)
        if (bounds && source) {
            if (mode === 'move') {
                const duration = end - start
                proposedClip.start = Math.max(bounds.start, Math.min(start, bounds.end - duration))
                proposedClip.end = proposedClip.start + duration
            } else if (edge === 'start') proposedClip.start = Math.max(start, bounds.start)
            else if (edge === 'end') proposedClip.end = Math.min(end, bounds.end)
        }
        if (!fitsBounds(proposedClip, bounds) || proposedClip.end - proposedClip.start < minimumDuration - 1e-9) return null
        const placedClip = policy === 'prevent'
            ? fitClipToFreeInterval({
                clip: proposedClip,
                otherClips: targetAfterRemoval?.actions ?? [],
                mode,
                edge,
                minimumDuration,
                maximumEnd: latestEnd,
            })
            : proposedClip
        if (!placedClip) return null
        const targetClips = [...(targetAfterRemoval?.actions ?? []), placedClip]
        const resizeHistory = mode === 'resize' && policy === 'ripple'
            ? resolveResizeHistory(baseRows, targetTrackId, clip.id, edge)
            : null
        const useResizeHistory = Boolean(resizeHistory
            && sameTimelineValue(resizeHistory.resultLayout, clipLayout(target.actions)))
        const historicalClips = useResizeHistory
            ? resizeHistory.baselineClips.map(value => {
                const current = targetClips.find(candidate => candidate.id === value.id)
                return current ? {...current, start: value.start, end: value.end} : value
            })
            : targetClips
        const historicalOriginalClip = useResizeHistory
            ? Object.assign({}, originalClip, {
                start: resizeHistory.baselineClip.start,
                end: resizeHistory.baselineClip.end,
            })
            : originalClip

        const laidOutClips = policy === 'ripple' && mode === 'resize'
            ? rippleResizedClips({
                clips: historicalClips,
                originalClip: historicalOriginalClip,
                proposedClip: placedClip,
                edge,
            })
            : policy === 'ripple'
                ? rippleClips(targetClips, placedClip)
            : targetClips.sort((left, right) => resolveClipInterval(left).start - resolveClipInterval(right).start)
        // Collision prevention is a hard invariant for committed layouts.
        if (!previewOnly && hasClipOverlaps(laidOutClips)) return null
        if (laidOutClips.some(value => value.start < 0)) return null
        if (laidOutClips.some(value => {
            const original = target.actions?.find(candidate => candidate.id === value.id)
            const changed = value.start !== original?.start || value.end !== original?.end
            // Ripple edits can move a bounded neighbor as well as the edited clip.
            if (value.relativeTo == null && (changed || value.id === clip.id) && !fitsBounds(value, clipBounds(value))) return true
            return original?.editable === false && changed
        })) return null
        const placedRows = rowsWithoutClip.map(row => row.id === targetTrackId
            ? {...row, actions: laidOutClips}
            : row)
        const nextRows = followParents(baseRows, placedRows, clip.id)
        if (!nextRows) return null
        const maximumEnd = maximumClipEnd(nextRows)
        if (!extendsDuration && maximumEnd * 1000 > baseDurationMillis) return null
        const durationMillis = extendsDuration
            ? Math.max(baseDurationMillis, maximumEnd * 1000)
            : baseDurationMillis
        const rangeEnd = Number(getRangeEndMillis?.())
        const rangeCoversDuration = Number.isFinite(rangeEnd)
            && rangeEnd >= baseDurationMillis - 1e-9
        const rangeEndMillis = getRangeEndFollowsDuration() || rangeCoversDuration ? durationMillis : rangeEnd
        return {rows: nextRows, durationMillis, rangeEndMillis}
    }

    /**
     * Build a public detail payload for a clip edit.
     *
     * @param {Object} state - Interaction state.
     * @param {Object} result - Proposed interaction result.
     * @param {Event} event - Triggering event.
     * @returns {Object} Public event detail.
     */
    const changeDetail = (state, result, event) => {
        const entry = findClipEntry(result.rows, state.clipId)
        const initialEntry = findClipEntry(state.baseRows, state.clipId)
        const clip = entry ? Object.assign({}, entry.clip, {trackId: entry.row.id}) : null
        const oldClip = initialEntry
            ? Object.assign({}, initialEntry.clip, {trackId: initialEntry.row.id})
            : null
        const originalClip = state.resizeOriginalClip
            ? Object.assign({}, state.resizeOriginalClip)
            : oldClip
        const dragStart = state.dragStart ?? null
        const drag = event
            ? {
                clientX: Number(event.clientX) || 0,
                clientY: Number(event.clientY) || 0,
                time: Number(state.targetTime ?? state.startTime) || 0,
                timeMillis: (Number(state.targetTime ?? state.startTime) || 0) * 1000,
                trackId: entry?.row.id ?? state.targetTrackId ?? null,
            }
            : null
        const resultDurationMillis = Number(result.durationMillis)
        const currentTimeMillis = Number(getCurrentTimeMillis?.())
        const durationMillis = state.mode === 'resize' && Number.isFinite(currentTimeMillis)
            ? Math.max(Number.isFinite(resultDurationMillis) ? resultDurationMillis : 0, currentTimeMillis)
            : result.durationMillis
        return {
            type: state.mode,
            edge: state.edge ?? null,
            resizeEdge: state.edge ?? null,
            clipId: state.clipId,
            fromTrackId: state.sourceTrackId,
            toTrackId: entry?.row.id ?? state.targetTrackId,
            start: clip?.start ?? null,
            end: clip?.end ?? null,
            clip,
            oldClip,
            originalClip,
            oldTimeline: {
                trackId: state.sourceTrackId,
                clip: oldClip,
                start: oldClip?.start ?? null,
                end: oldClip?.end ?? null,
            },
            newTimeline: {
                trackId: entry?.row.id ?? state.targetTrackId,
                clip,
                start: clip?.start ?? null,
                end: clip?.end ?? null,
            },
            originalTimeline: {
                trackId: state.sourceTrackId,
                clip: originalClip,
                start: originalClip?.start ?? null,
                end: originalClip?.end ?? null,
            },
            dragStart,
            drag,
            durationMillis,
            rangeEndMillis: result.rangeEndMillis,
            tracks: result.rows.map(row => {
                const track = Object.assign({}, row)
                const actions = track.actions ?? []
                delete track.actions
                delete track.locked
                delete track.movable
                delete track.fixed
                return {...track, clips: actions}
            }),
            previousTracks: state.baseRows.map(row => {
                const track = Object.assign({}, row)
                const actions = track.actions ?? []
                delete track.actions
                delete track.locked
                delete track.movable
                delete track.fixed
                return {...track, clips: actions}
            }),
            event,
        }
    }

    /**
     * Preview a clip movement or resize from the current pointer position.
     *
     * @param {Object} state - Active interaction state.
     * @param {PointerEvent} event - Pointer event.
     */
    const preview = (state, event) => {
        const entry = findClipEntry(state.baseRows, state.clipId)
            ?? (state.optionClip
                ? {
                    row: state.baseRows.find(row => row.id === state.sourceTrackId)
                        ?? state.baseRows.find(row => row.id === state.targetTrackId)
                        ?? null,
                    clip: state.optionClip,
                }
                : null)
        if (!entry || entry.clip.editable === false || (state.mode === 'resize' && entry.clip.resizable === false)) return
        const previousSnap = {
            time: Number(state.snapTargetTime),
            clipId: state.snapTargetClipId,
            edge: state.snapTargetEdge,
            kind: state.snapTargetKind,
        }
        const hasPreviousSnap = Number.isFinite(previousSnap.time)
        state.previewClientX = event.clientX
        state.previewClientY = event.clientY
        state.previewShiftKey = event.shiftKey === true
        state.previewAltKey = event.altKey === true
        state.snapTargetTime = null
        state.snapTargetClipId = null
        state.snapTargetEdge = null
        const delta = getTimeAtClientX(event.clientX) - state.startTime
        state.targetTime = getTimeAtClientX(event.clientX)
        const duration = state.originalEnd - state.originalStart
        const timeline = getTimelineConfig()
        const baseDuration = (Number(getProjectionDurationMillis()) || 0) / 1000
        const previousTargetTrackId = state.targetTrackId
        const target = state.mode === 'move'
            ? state.external === true
                ? state.baseRows.find(row => row.id === state.targetTrackId)
                : getTrackAtClientY(event.clientY)
            : state.baseRows.find(row => row.id === state.sourceTrackId)
        const targetTrack = target ?? state.baseRows.find(row => row.id === state.sourceTrackId)
        const invalidTarget = state.mode === 'move' && (!target || !trackAcceptsClip(target, entry.clip))
        const minimumDuration = minimumClipDuration(targetTrack, entry.clip)
        const durationPolicy = timeline.durationPolicy ?? 'extend'
        const extendsDuration = durationPolicy !== 'fixed'
            && (state.mode !== 'resize' || timeline.resizeExtendsDuration !== false)
        let start = state.originalStart
        let end = state.originalEnd

        const constrainResizeBoundary = () => {
            if (state.mode !== 'resize') return
            if (state.edge === 'start' && Number.isFinite(state.resizeMinimumStart)) {
                start = Math.max(state.resizeMinimumStart, start)
            }
            if (state.edge === 'end' && Number.isFinite(state.resizeMaximumEnd)) {
                end = Math.min(state.resizeMaximumEnd, end)
            }
        }

        if (state.mode === 'move') {
            start = Math.max(0, state.originalStart + delta - (state.pointerOffsetSeconds ?? 0))
            end = start + duration
            if (!extendsDuration) {
                start = Math.min(start, Math.max(0, baseDuration - duration))
                end = start + duration
            }
        } else if (state.edge === 'start') {
            start = Math.max(0, Math.min(state.originalStart + delta, state.originalEnd - minimumDuration))
        } else {
            end = Math.max(state.originalStart + minimumDuration, state.originalEnd + delta)
            if (!extendsDuration) end = Math.min(end, baseDuration)
        }
        constrainResizeBoundary()

        const unsnappedInterval = {start, end}
        const previousUnsnappedInterval = state.lastUnsnappedInterval
        state.lastUnsnappedInterval = unsnappedInterval
        let magnetic = null
        let snapped = null
        state.previewClip = Object.assign({}, entry.clip, {start, end})

        const snap = resolveSnap({secondary: (state.mode === 'move' || state.mode === 'resize') && event.shiftKey === true})
        if (snap && !event.altKey) {
            const rulerThresholdSeconds = previousSnap.kind === 'ruler'
                ? snap.releaseThresholdSeconds
                : snap.thresholdSeconds
            snapped = snapClipToMajorUnits({start, end, mode: state.mode, edge: state.edge,
                ...snap,
                thresholdSeconds: rulerThresholdSeconds,
            })
            const filterThresholdSeconds = Math.max(
                Number(snap.thresholdSeconds) || 0,
                (Number(snap.releaseThresholdPixels) || 0) / Math.max(Number.EPSILON, Number(snap.pixelsPerSecond) || 1),
            )
            const targetStart = Math.min(start, end) - filterThresholdSeconds
            const targetEnd = Math.max(start, end) + filterThresholdSeconds
            const crossingTrackId = targetTrack.id === state.sourceTrackId ? null : targetTrack.id
            const targets = [0, {time: Number(getCurrentTimeMillis?.()) / 1000}, ...markerSnapTargets(), ...boundTargets(entry.clip)]
            state.baseRows.forEach(row => (row.actions ?? []).forEach(clip => {
                if (String(clip.id) === String(state.clipId)) return
                const interval = resolveClipInterval(clip)
                const includeTarget = time => time >= targetStart && time <= targetEnd
                    || crossingTrackId !== null && String(row.id) === String(crossingTrackId)
                if (includeTarget(interval.start)) targets.push({time: interval.start, clipId: clip.id, edge: 'start', trackId: row.id})
                if (includeTarget(interval.end)) targets.push({time: interval.end, clipId: clip.id, edge: 'end', trackId: row.id})
            }))
            const hasPreviousClipSnap = hasPreviousSnap
                && previousSnap.kind === 'clip'
                && previousSnap.clipId !== null
                && previousSnap.clipId !== undefined
            const magneticTargets = hasPreviousClipSnap
                ? targets.filter(target => String(target.clipId) === String(previousSnap.clipId)
                    && target.edge === previousSnap.edge)
                : targets
            magnetic = resolveClipTargetSnap({start, end, mode: state.mode, edge: state.edge,
                targets: magneticTargets,
                thresholdPixels: hasPreviousClipSnap ? snap.releaseThresholdPixels : snap.thresholdPixels,
                pixelsPerSecond: snap.pixelsPerSecond,
                thresholdSeconds: snap.thresholdSeconds,
                previousInterval: previousUnsnappedInterval,
                crossingTrackId,
                isValid: !invalidTarget ? interval => {
                    const candidateResult = place({
                        baseRows: state.baseRows,
                        clip: Object.assign({}, entry.clip, interval),
                        targetTrackId: targetTrack.id,
                        mode: state.mode,
                        edge: state.edge,
                    })
                    if (!candidateResult) return false
                    const candidateEntry = findClipEntry(candidateResult.rows, state.clipId)
                    if (!candidateEntry) return false
                    const candidateInterval = resolveClipInterval(candidateEntry.clip)
                    return Math.abs(candidateInterval.start - interval.start) <= 1e-9
                        && Math.abs(candidateInterval.end - interval.end) <= 1e-9
                } : undefined,
            })
            const preferred = magnetic ?? snapped
            start = preferred.start
            end = preferred.end
        }
        if (state.mode === 'move') {
            start = Math.max(0, start)
            if (!extendsDuration) start = Math.min(start, Math.max(0, baseDuration - duration))
            end = start + duration
        } else if (state.edge === 'start') {
            start = Math.max(0, Math.min(start, state.originalEnd - minimumDuration))
        } else {
            end = Math.max(state.originalStart + minimumDuration, end)
            if (!extendsDuration) end = Math.min(end, baseDuration)
        }
        constrainResizeBoundary()

        const preferredInterval = {start, end}
        const candidates = [preferredInterval]
        if (snapped && !candidates.some(candidate => candidate.start === snapped.start && candidate.end === snapped.end)) {
            candidates.push(snapped)
        }
        if (!candidates.some(candidate => candidate.start === unsnappedInterval.start && candidate.end === unsnappedInterval.end)) {
            candidates.push(unsnappedInterval)
        }
        let result = null
        let committedInterval = null
        for (const candidate of candidates) {
            const candidateResult = invalidTarget ? null : place({
                baseRows: state.baseRows,
                clip: Object.assign({}, entry.clip, candidate),
                targetTrackId: targetTrack.id,
                mode: state.mode,
                edge: state.edge,
            })
            if (!candidateResult) continue
            result = candidateResult
            const committedEntry = findClipEntry(candidateResult.rows, state.clipId)
            const committedClip = committedEntry?.clip
            committedInterval = committedClip ? resolveClipInterval(committedClip) : candidate
            break
        }
        start = committedInterval?.start ?? preferredInterval.start
        end = committedInterval?.end ?? preferredInterval.end
        const magneticApplied = Boolean(magnetic
            && committedInterval
            && committedInterval.start === magnetic.start
            && committedInterval.end === magnetic.end)
        const rulerSnapApplied = Boolean(snapped
            && committedInterval
            && (state.mode === 'resize'
                ? state.edge === 'start'
                    ? snapped.start !== unsnappedInterval.start
                    : snapped.end !== unsnappedInterval.end
                : snapped.start !== unsnappedInterval.start || snapped.end !== unsnappedInterval.end)
            && committedInterval.start === snapped.start
            && committedInterval.end === snapped.end)
        if (magneticApplied) {
            state.snapTargetTime = magnetic.targetTime
            state.snapTargetClipId = magnetic.targetClipId
            state.snapTargetEdge = magnetic.targetEdge
            state.snapTargetKind = magnetic.targetKind ?? (magnetic.targetClipId === null || magnetic.targetClipId === undefined ? 'target' : 'clip')
        } else if (rulerSnapApplied) {
            state.snapTargetTime = state.mode === 'resize'
                ? state.edge === 'start' ? snapped.start : snapped.end
                : snapped.start !== unsnappedInterval.start ? snapped.start : snapped.end
            state.snapTargetClipId = null
            state.snapTargetEdge = null
            state.snapTargetKind = 'ruler'
        } else {
            state.snapTargetTime = null
            state.snapTargetClipId = null
            state.snapTargetEdge = null
            state.snapTargetKind = null
        }
        state.previewClip = Object.assign({}, entry.clip, {start, end})
        state.previousTargetTrackId = previousTargetTrackId
        state.targetTrackId = targetTrack.id
        if (!result) {
            state.dropRejected = true
            state.lastResult = null
            // Keep the last valid layout visible while the rejected pointer
            // position is marked on the target track. Invalid overlaps never
            // enter the transient row state, even during a preview.
            setRows(state.baseRows)
            setInteractionDurationMillis(state.initialDurationMillis)
            if (Number.isFinite(state.initialRangeEndMillis)) setRangeEndMillis(state.initialRangeEndMillis)
            render()
            return
        }
        state.dropRejected = false
        state.lastResult = result
        if (state.external === true) {
            // External insertion keeps the controlled rows untouched while the
            // overlay preview follows the native drag. The complete placement
            // result is retained for the drop commit.
            render()
            return
        }
        setRows(result.rows)
        setRangeEndMillis(result.rangeEndMillis)
        setInteractionDurationMillis(result.durationMillis)
        if (state.external !== true) emit('clip-changing', changeDetail(state, result, event))
        render()
    }

    /**
     * Commit a keyboard clip resize in one step.
     *
     * @param {string} clipId - Clip identifier.
     * @param {'start'|'end'} edge - Resized edge.
     * @param {KeyboardEvent} event - Keyboard event.
     */
    /**
     * Resolve an extension transaction for one clip.
     *
     * @param {string} clipId - Clip identifier.
     * @returns {{rows: Array, durationMillis: number, rangeEndMillis: number}|null} Extension result.
     */
    const extend = clipId => {
        const rows = cloneRows(getRows())
        const entry = findClipEntry(rows, clipId)
        if (!entry || entry.clip.editable === false || entry.row.editable === false) return null
        const otherClips = (entry.row.actions ?? []).filter(value => value.id !== clipId)
        const interval = resolveClipExtension({
            clip: entry.clip,
            otherClips,
            durationSeconds: (Number(getProjectionDurationMillis()) || 0) / 1000,
        })
        const bounds = clipBounds(entry.clip)
        if (bounds) {
            interval.start = Math.max(interval.start, bounds.start)
            interval.end = Math.min(interval.end, bounds.end)
        }
        return place({
            baseRows: rows,
            clip: {...entry.clip, ...interval},
            targetTrackId: entry.row.id,
            mode: 'move',
        })
    }

    const resizeByKeyboard = (clipId, edge, event) => {
        if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
        if (getTimelineConfig().editable === false) return
        event.preventDefault()
        event.stopImmediatePropagation()
        const rows = getRows()
        const entry = findClipEntry(rows, clipId)
        if (!entry || entry.clip.editable === false || entry.clip.resizable === false) return
        const timeline = getTimelineConfig()
        const configuredStep = Number(timeline.keyboardStepSeconds)
        const step = configuredStep > 0 ? configuredStep : 0.1
        const delta = (event.key === 'ArrowRight' ? 1 : -1) * step * (event.shiftKey ? 10 : 1)
        const interval = resolveClipInterval(entry.clip)
        const minimumDurationValue = minimumClipDuration(entry.row, entry.clip)
        const resizeBaseline = getResizeBaseline({rows, trackId: entry.row.id, clipId, edge})
        const nextClip = edge === 'start'
            ? Object.assign({}, entry.clip, {start: Math.max(0, Math.min(interval.start + delta, interval.end - minimumDurationValue))})
            : Object.assign({}, entry.clip, {end: Math.max(interval.start + minimumDurationValue, interval.end + delta)})
        if (edge === 'start' && resizeBaseline) nextClip.start = Math.max(resizeBaseline.start, nextClip.start)
        if (edge === 'end' && resizeBaseline) nextClip.end = Math.min(resizeBaseline.end, nextClip.end)
        const state = {
            mode: 'resize',
            edge,
            clipId,
            sourceTrackId: entry.row.id,
            targetTrackId: entry.row.id,
            startTime: interval[edge === 'start' ? 'start' : 'end'],
            targetTime: interval[edge === 'start' ? 'start' : 'end'],
            baseRows: cloneRows(rows),
            resizeOriginalClip: resizeBaseline?.clip ?? Object.assign({}, entry.clip),
            resizeMinimumStart: resizeBaseline?.start,
            resizeMaximumEnd: resizeBaseline?.end,
            dragStart: {
                clientX: Number(event.clientX) || 0,
                clientY: Number(event.clientY) || 0,
                time: interval[edge === 'start' ? 'start' : 'end'],
                timeMillis: interval[edge === 'start' ? 'start' : 'end'] * 1000,
                trackId: entry.row.id,
            },
        }
        const result = place({
            baseRows: cloneRows(rows),
            clip: nextClip,
            targetTrackId: entry.row.id,
            mode: 'resize',
            edge,
        })
        if (!result) return
        recordResizeResult({baseRows: rows, result, clipId, edge})
        const detail = changeDetail(state, result, event)
        if (emitBefore('clip-change', detail).defaultPrevented) return
        setRows(result.rows)
        setRangeEndMillis(result.rangeEndMillis)
        setInteractionDurationMillis(result.durationMillis)
        emit('clip-change', detail)
        render()
        emitAfter('clip-change', detail)
    }

    /**
     * Move an editable clip by a rendered pixel increment from the keyboard.
     *
     * @param {string} clipId - Clip identifier.
     * @param {KeyboardEvent} event - Keyboard event.
     */
    const moveByKeyboard = (clipId, event) => {
        if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
        if (getTimelineConfig().editable === false) return
        event.preventDefault()
        event.stopImmediatePropagation()
        const rows = getRows()
        const entry = findClipEntry(rows, clipId)
        if (!entry || entry.clip.editable === false || entry.row.editable === false) return

        const ruler = getMajorRulerUnit?.()
        const pixelsPerSecond = Number(ruler?.pixels) / Number(ruler?.seconds)
        if (!Number.isFinite(pixelsPerSecond) || pixelsPerSecond <= 0) return
        const pixelStep = event.altKey ? 10 : 1
        const direction = event.key === 'ArrowRight' ? 1 : -1
        const interval = resolveClipInterval(entry.clip)
        const duration = interval.duration
        const delta = direction * pixelStep / pixelsPerSecond
        const unsnappedInterval = {
            start: Math.max(0, interval.start + delta),
            end: Math.max(0, interval.start + delta) + duration,
        }
        const timeline = getTimelineConfig()
        const baseDuration = (Number(getProjectionDurationMillis()) || 0) / 1000
        const extendsDuration = timeline.durationPolicy !== 'fixed'
        if (!extendsDuration && unsnappedInterval.end > baseDuration) {
            unsnappedInterval.end = baseDuration
            unsnappedInterval.start = Math.max(0, baseDuration - duration)
        }

        let snapped = null
        let magnetic = null
        const snap = resolveSnap({secondary: false})
        if (snap) {
            snapped = snapClipToMajorUnits({
                ...unsnappedInterval,
                mode: 'move',
                edge: null,
                ...snap,
            })
            const snapDelta = Number(snapped?.start) - interval.start
            if (!Number.isFinite(snapDelta)
                || Math.abs(snapDelta) <= 1e-9
                || direction * snapDelta < 0) {
                snapped = null
            }
            const targets = [0, {time: Number(getCurrentTimeMillis?.()) / 1000}, ...markerSnapTargets(), ...boundTargets(entry.clip)]
            rows.forEach(row => (row.actions ?? []).forEach(clip => {
                if (String(clip.id) === String(clipId)) return
                const targetInterval = resolveClipInterval(clip)
                targets.push(
                    {time: targetInterval.start, clipId: clip.id, edge: 'start'},
                    {time: targetInterval.end, clipId: clip.id, edge: 'end'},
                )
            }))
            magnetic = resolveClipTargetSnap({
                ...unsnappedInterval,
                mode: 'move',
                edge: null,
                targets,
                thresholdPixels: snap.thresholdPixels,
                pixelsPerSecond: snap.pixelsPerSecond,
                thresholdSeconds: snap.thresholdSeconds,
                isValid: candidate => {
                    const candidateResult = place({
                        baseRows: rows,
                        clip: Object.assign({}, entry.clip, candidate),
                        targetTrackId: entry.row.id,
                        mode: 'move',
                    })
                    return Boolean(candidateResult)
                },
            })
            const magneticDelta = Number(magnetic?.start) - interval.start
            if (!Number.isFinite(magneticDelta)
                || Math.abs(magneticDelta) <= 1e-9
                || direction * magneticDelta < 0) {
                magnetic = null
            }
        }

        const candidates = [magnetic, snapped, unsnappedInterval].filter(Boolean)
        let result = null
        for (const candidate of candidates) {
            result = place({
                baseRows: cloneRows(rows),
                clip: Object.assign({}, entry.clip, candidate),
                targetTrackId: entry.row.id,
                mode: 'move',
            })
            if (result) break
        }
        if (!result) return

        const state = {
            mode: 'move',
            edge: null,
            clipId,
            sourceTrackId: entry.row.id,
            targetTrackId: entry.row.id,
            startTime: interval.start,
            targetTime: result.rows.find(row => row.id === entry.row.id)?.actions
                ?.find(clip => clip.id === clipId)?.start ?? interval.start,
            baseRows: cloneRows(rows),
            dragStart: {
                clientX: Number(event.clientX) || 0,
                clientY: Number(event.clientY) || 0,
                time: interval.start,
                timeMillis: interval.start * 1000,
                trackId: entry.row.id,
            },
        }
        const detail = changeDetail(state, result, event)
        if (emitBefore('clip-change', detail).defaultPrevented) return
        setRows(result.rows)
        setRangeEndMillis(result.rangeEndMillis)
        setInteractionDurationMillis(result.durationMillis)
        emit('clip-change', detail)
        render()
        emitAfter('clip-change', detail)
    }

    return {changeDetail, extend, findClipEntry, getResizeBaseline, moveByKeyboard, place, preview, recordResizeResult, resizeByKeyboard, snapCutTime}
}
