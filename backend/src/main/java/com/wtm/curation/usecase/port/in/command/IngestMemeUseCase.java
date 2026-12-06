package com.wtm.curation.usecase.port.in.command;

import com.wtm.curation.entity.Origin;
import com.wtm.shared.MemeProfile;
import java.util.UUID;

public interface IngestMemeUseCase {

    IngestOutcome handle(Input input);

    IngestOutcome handleAnnotated(Input input, MemeProfile profile);

    Preflight preflight(byte[] image);

    record Preflight(Status status, UUID templateId, String reason) {
        public enum Status { ELIGIBLE, DUPLICATE, REJECTED }
    }

    /** @param suggestedName a title or file name for the picture, or null when there is none */
    record Input(byte[] image, String suggestedName, Origin origin) {
    }
}
