// Lo que Ajustes lee por su cuenta sobre campos y opciones.
import { CLOSING_TABLES, def, FIELD_TABLES } from '../../app/data/queryDefs';
import { OPTION_USE_TABLES, type FieldOption, type Id } from '../../core';
import { mergePreview } from './lib/merge';

export const settingsDefs = {
  /** Quién usa cada opción de un campo. */
  optionUses: (ws: Id, fieldId: Id) => def(['fields.optionUses', ws, fieldId], ['transactions', 'fields', ...OPTION_USE_TABLES], (c) => c.fields.optionUses(fieldId)),
  fieldUsage: (ws: Id, fieldId: Id) => def(['fields.usage', ws, fieldId], ['fields', 'transactions', ...OPTION_USE_TABLES], (c) => c.fields.usage(fieldId)),
  similarOptions: (ws: Id, fieldId: Id, label: string) => def(['fields.similar', ws, fieldId, label], [...FIELD_TABLES], (c) => c.fields.similarOptions(fieldId, label)),
  /** Cuántos movimientos se moverían al juntar una opción con otra, y cuántos se quedan por estar cerrados. */
  mergePreview: (ws: Id, option: Pick<FieldOption, 'id' | 'fieldId'>) =>
    def(['fields.mergePreview', ws, option.id], ['transactions', 'transaction_field_values', 'field_options', 'workspaces', ...CLOSING_TABLES], (c) => mergePreview(c, ws, option)),
};
