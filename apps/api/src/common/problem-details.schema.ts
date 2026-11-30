import { applyDecorators } from '@nestjs/common';
import {
  ApiExtraModels,
  ApiProperty,
  ApiPropertyOptional,
  ApiResponse,
  getSchemaPath,
} from '@nestjs/swagger';
import type { FieldError, ProblemDetails } from '@identityhub/shared';

export class FieldErrorSchema implements FieldError {
  @ApiProperty({ example: 'title' })
  field!: string;

  @ApiProperty({ example: 'Title must be 1–255 characters' })
  message!: string;
}

export class ProblemDetailsSchema implements ProblemDetails {
  @ApiProperty({ description: 'Stable code that clients branch on, e.g. jira-not-connected' })
  type!: string;

  @ApiProperty({ description: 'What happened, written for the end user' })
  title!: string;

  @ApiProperty()
  status!: number;

  @ApiPropertyOptional({ description: 'What to do next' })
  detail?: string;

  @ApiPropertyOptional({ type: [FieldErrorSchema], description: 'Field-level errors' })
  errors?: FieldErrorSchema[];
}

/**
 * Documents an error response as `application/problem+json` (decision A9) in Swagger, with an
 * example built from the first type so each status shows its own code.
 */
export function ApiProblemResponse(status: number, types: string[], note?: string) {
  const example: ProblemDetails = {
    type: types[0],
    title: 'What happened',
    status,
    detail: 'What to do next.',
  };
  return applyDecorators(
    ApiExtraModels(ProblemDetailsSchema),
    ApiResponse({
      status,
      description: note ? `${types.join(', ')}: ${note}` : types.join(', '),
      content: {
        'application/problem+json': {
          schema: { $ref: getSchemaPath(ProblemDetailsSchema) },
          example,
        },
      },
    }),
  );
}
