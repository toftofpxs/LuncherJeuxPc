import { useCallback, useEffect, useState } from 'react'
import { modsService, type ModTool } from '../services/modsService'

/** Outils détectés, gardés entre deux ouvertures de la page. */
let toolsMemory: ModTool[] | null = null

export function useModTools() {
  const [tools, setTools] = useState<ModTool[] | null>(toolsMemory)
  const reload = useCallback(() => {
    modsService
      .tools()
      .then((list) => {
        toolsMemory = list
        setTools(list)
      })
      .catch(() => setTools([]))
  }, [])
  useEffect(() => {
    void Promise.resolve().then(reload)
  }, [reload])
  return { tools, reload }
}
