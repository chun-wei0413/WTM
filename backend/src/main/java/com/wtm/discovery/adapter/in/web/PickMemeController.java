package com.wtm.discovery.adapter.in.web;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.wtm.discovery.usecase.port.in.command.PreparePickUseCase;
import com.wtm.discovery.usecase.port.in.query.PickMemeUseCase;
import com.wtm.discovery.usecase.port.in.query.PickResult;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.io.UncheckedIOException;
import org.springframework.http.MediaType;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.bind.annotation.ResponseStatus;

@RestController
class PickMemeController {

    private final PickMemeUseCase pick;
    private final ObjectMapper json;
    private final PreparePickUseCase preparation;

    PickMemeController(PickMemeUseCase pick, ObjectMapper json, PreparePickUseCase preparation) {
        this.pick = pick;
        this.json = json;
        this.preparation = preparation;
    }

    @PostMapping("/api/templates/pick/prepare")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void prepare() {
        preparation.prepare();
    }

    /** Returns the full answer in one response for clients that expect JSON. */
    @PostMapping("/api/templates/pick")
    PickResult pick(@RequestBody PickRequest request, @AuthenticationPrincipal Jwt jwt) {
        return pick.handle(new PickMemeUseCase.Input(jwt.getSubject(), request.situation()));
    }

    @PostMapping("/api/templates/pick/stream")
    void stream(@RequestBody PickRequest request, @AuthenticationPrincipal Jwt jwt, HttpServletResponse response) {
        PickResult result = pick.handle(new PickMemeUseCase.Input(jwt.getSubject(), request.situation()), selection -> {
            response.setContentType(MediaType.APPLICATION_NDJSON_VALUE);
            response.setHeader("Cache-Control", "no-store");
            response.setHeader("X-Accel-Buffering", "no");
            writeLine(response, selection);
        });
        if (result.chosen() != null) {
            writeLine(response, new Explanation(result.reason()));
        }
    }

    private void writeLine(HttpServletResponse response, Object message) {
        try {
            var output = response.getOutputStream();
            output.write(json.writeValueAsBytes(message));
            output.write('\n');
            response.flushBuffer();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private record Explanation(String reason) {}

    record PickRequest(String situation) {
    }
}
