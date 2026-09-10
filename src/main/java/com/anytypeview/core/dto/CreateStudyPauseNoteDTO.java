package com.anytypeview.core.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import java.time.LocalDate;

public record CreateStudyPauseNoteDTO(
    @NotNull LocalDate startDate,
    @NotNull LocalDate endDate,
    @NotBlank String reason,
    @NotBlank @Pattern(regexp = "#(?:7c3aed|2563eb|d97706|db2777)") String color
) {
}
