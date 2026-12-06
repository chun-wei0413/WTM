package com.wtm.curation.usecase.service;

import com.wtm.curation.entity.ImageInfo;
import com.wtm.curation.entity.MemeTemplate;
import com.wtm.curation.entity.Origin;
import com.wtm.curation.usecase.port.in.DuplicateImageException;
import com.wtm.curation.usecase.port.in.UnsupportedImageException;
import com.wtm.curation.usecase.port.in.command.IngestMemeUseCase;
import com.wtm.curation.usecase.port.in.command.IngestOutcome;
import com.wtm.curation.usecase.port.out.image.ImageFingerprintPort;
import com.wtm.curation.usecase.port.out.image.ImageFingerprintPort.Fingerprint;
import com.wtm.curation.usecase.port.out.image.ImageInspectorPort;
import com.wtm.curation.usecase.port.out.image.ImageInspectorPort.InspectedImage;
import com.wtm.curation.usecase.port.out.library.LibraryPort;
import com.wtm.shared.MemeProfile;
import com.wtm.shared.TemplateId;
import com.wtm.shared.port.ObjectStoragePort;
import java.util.Optional;
import java.util.UUID;

/**
 * Adds one picture to the library, unless it is not a usable picture or the library already has it.
 * An added picture is a draft until the vision model has looked at it.
 */
public class IngestMemeService implements IngestMemeUseCase {

    /** Name given until the picture has been looked at and can be named after what it shows. */
    public static final String PLACEHOLDER_NAME = "未命名梗圖";

    /** Pictures smaller than this in either direction are icons, thumbnails or noise. */
    static final int MIN_SIDE = 100;

    /** Two perceptual hashes this many bits apart or fewer count as the same picture. */
    static final int MAX_HASH_DISTANCE = 4;

    private static final int MAX_NAME_LENGTH = 60;

    private final ImageInspectorPort inspector;
    private final ImageFingerprintPort fingerprints;
    private final LibraryPort library;
    private final ObjectStoragePort storage;

    public IngestMemeService(ImageInspectorPort inspector, ImageFingerprintPort fingerprints,
                             LibraryPort library, ObjectStoragePort storage) {
        this.inspector = inspector;
        this.fingerprints = fingerprints;
        this.library = library;
        this.storage = storage;
    }

    @Override
    public IngestOutcome handle(Input input) {
        return ingest(input, null);
    }

    @Override
    public IngestOutcome handleAnnotated(Input input, MemeProfile profile) {
        if (!profile.isComplete() || profile.usageExamples().stream().noneMatch(example -> !example.isBlank())) {
            return IngestOutcome.rejected("An annotated picture needs a meaning and at least one usage example");
        }
        return ingest(input, profile);
    }

    @Override
    public Preflight preflight(byte[] image) {
        try {
            return findDuplicate(check(image))
                    .map(id -> new Preflight(Preflight.Status.DUPLICATE, id, "Already in the library"))
                    .orElseGet(() -> new Preflight(Preflight.Status.ELIGIBLE, null, null));
        } catch (UnsupportedImageException e) {
            return new Preflight(Preflight.Status.REJECTED, null, e.getMessage());
        }
    }

    private record Candidate(InspectedImage info, Fingerprint fingerprint) {}

    private Candidate check(byte[] image) {
        InspectedImage info = inspector.inspect(image);
        if (info.width() < MIN_SIDE || info.height() < MIN_SIDE) {
            throw new UnsupportedImageException("The picture is too small (" + info.width() + "×" + info.height() + ")");
        }
        return new Candidate(info, fingerprints.of(image));
    }

    private Optional<UUID> findDuplicate(Candidate candidate) {
        Fingerprint hash = candidate.fingerprint();
        return library.findDuplicate(hash.sha256(), hash.perceptualHash(), MAX_HASH_DISTANCE);
    }

    private IngestOutcome ingest(Input input, MemeProfile profile) {
        byte[] image = input.image();
        String suggestedName = input.suggestedName();
        Origin origin = input.origin();
        Candidate candidate;
        try {
            candidate = check(image);
        } catch (UnsupportedImageException e) {
            return IngestOutcome.rejected(e.getMessage());
        }

        InspectedImage info = candidate.info();
        Fingerprint fingerprint = candidate.fingerprint();
        Optional<UUID> existing = findDuplicate(candidate);
        if (existing.isPresent()) {
            return IngestOutcome.duplicate(existing.get());
        }

        TemplateId id = TemplateId.newId();
        String key = "library/" + id.value() + "." + info.extension();
        MemeTemplate draft = MemeTemplate.draft(id, nameFor(suggestedName), new ImageInfo(key, info.width(),
                info.height(), fingerprint.sha256(), fingerprint.perceptualHash()));
        if (profile != null) {
            draft.reviseProfile(profile);
        }

        storage.put(key, image, info.contentType());
        try {
            if (profile == null) {
                library.add(draft, origin);
            } else {
                library.addAnnotated(draft, origin);
            }
        } catch (DuplicateImageException e) {
            deleteQuietly(key, e);
            return IngestOutcome.duplicate(library.findDuplicate(fingerprint.sha256(), fingerprint.perceptualHash(), 0)
                    .orElse(null));
        } catch (RuntimeException e) {
            deleteQuietly(key, e);
            throw e;
        }
        return IngestOutcome.imported(id.value());
    }

    /** Turns a title or file name into a tidy display name. */
    static String nameFor(String suggested) {
        if (suggested == null) {
            return PLACEHOLDER_NAME;
        }
        String name = suggested.replaceAll("\\.[A-Za-z0-9]{2,5}$", "")   // file extension
                .replaceAll("[_\\-]+", " ")
                .replaceAll("\\s+", " ")
                .strip();
        if (name.isEmpty() || name.matches("[0-9a-fA-F \\-]{16,}")) {      // empty, or just a hash or number
            return PLACEHOLDER_NAME;
        }
        return name.codePointCount(0, name.length()) > MAX_NAME_LENGTH
                ? name.substring(0, name.offsetByCodePoints(0, MAX_NAME_LENGTH))
                : name;
    }

    private void deleteQuietly(String key, RuntimeException cause) {
        try {
            storage.delete(key);
        } catch (RuntimeException cleanupFailure) {
            cause.addSuppressed(cleanupFailure);
        }
    }
}
