package com.wtm.curation.adapter.in.web;

import com.wtm.curation.entity.Origin;
import com.wtm.curation.usecase.port.in.command.DraftTemplateUseCase;
import com.wtm.curation.usecase.port.in.command.IngestMemeUseCase;
import com.wtm.curation.usecase.port.in.command.IngestOutcome;
import com.wtm.shared.MemeProfile;
import com.wtm.shared.Reference;
import com.wtm.shared.TemplateId;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.io.IOException;
import java.net.URI;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

/** Adds a picture as a new, draft template (administrators only). */
@RestController
class DraftTemplateController {

    private final DraftTemplateUseCase draft;
    private final IngestMemeUseCase ingest;

    DraftTemplateController(DraftTemplateUseCase draft, IngestMemeUseCase ingest) {
        this.draft = draft;
        this.ingest = ingest;
    }

    @PostMapping(value = "/api/admin/templates", consumes = "multipart/form-data")
    ResponseEntity<CreatedResponse> draft(@RequestParam @NotBlank String name,
                                          @RequestParam("file") MultipartFile file) throws IOException {
        TemplateId id = draft.handle(new DraftTemplateUseCase.Input(name, file.getBytes()));
        return ResponseEntity.created(URI.create("/api/admin/templates/" + id.value()))
                .body(new CreatedResponse(id.value()));
    }

    record CreatedResponse(UUID id) {
    }

    @PostMapping(value = "/api/admin/collection/preflight", consumes = "multipart/form-data")
    IngestMemeUseCase.Preflight preflight(@RequestPart("file") MultipartFile file) throws IOException {
        return ingest.preflight(file.getBytes());
    }

    @PostMapping(value = "/api/admin/collection/annotated", consumes = "multipart/form-data")
    IngestOutcome addAnnotated(@RequestPart("annotation") @Valid AnnotatedRequest annotation,
                               @RequestPart("file") MultipartFile file) throws IOException {
        Origin origin = new Origin("ANNOTATED", annotation.sourceUrl(), annotation.pageUrl(),
                annotation.attribution(), annotation.licenseNote(), annotation.reference());
        return ingest.handleAnnotated(new IngestMemeUseCase.Input(file.getBytes(), annotation.title(), origin),
                annotation.profile());
    }

    record AnnotatedRequest(@NotBlank String title, @NotNull MemeProfile profile, String sourceUrl,
                            String pageUrl, String attribution, String licenseNote, Reference reference) {
    }
}
