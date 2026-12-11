import {useMemo} from 'react';
import {groupTemplatesByCategory} from '../../../shared/feedLabeling';
import type {MappingTemplate} from '../../types';

export interface GroupedTemplateOptionsProps {
  templates: MappingTemplate[];
  showRuleCount?: boolean;
}

export function GroupedTemplateOptions({
  templates,
  showRuleCount = false,
}: GroupedTemplateOptionsProps) {
  const groups = useMemo(() => groupTemplatesByCategory(templates), [templates]);

  return (
    <>
      {groups.map((grp) => (
        <optgroup key={grp.category.key} label={grp.category.label}>
          {grp.items.map((tpl) => (
            <option key={tpl.id} value={String(tpl.id)} title={tpl.description || tpl.name}>
              {tpl.name}
              {showRuleCount ? ` (${tpl.endpoint} · ${tpl.mapping.length} reguł)` : ''}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}
